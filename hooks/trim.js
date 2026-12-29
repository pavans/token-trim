'use strict';
// PreToolUse hook: sends noisy build, test and lint commands through filter.js.
// Any doubt or error means no output, so the original command runs unchanged.
const fs = require('fs');
const path = require('path');
const { enabled } = require('./store');

const END = '(?=$|[\\s:])';
const TASK = '(?:test|tests|t|build|lint|typecheck|type-check|check|compile|verify|ci)';
const rx = (s) => new RegExp('^(?:' + s + ')' + END);

// Matched after environment variables, runners (npx, bundle exec...) and paths are removed.
const COMMANDS = [
  // JavaScript / TypeScript
  rx(`(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+|run-script\\s+)?${TASK}`),
  rx('jest|vitest|mocha|ava|tsc|eslint|stylelint|webpack|rollup'),
  rx('(?:vite|next|nuxt|astro|ng)\\s+(?:build|lint)|playwright\\s+test|cypress\\s+run|node\\s+--test|deno\\s+(?:test|lint|check)'),
  rx(`biome\\s+(?:check|lint|ci)|prettier\\s+(?:--check|-c)|(?:nx|turbo)\\s+(?:run\\s+|run-many\\s+|affected\\s+)?.*\\b${TASK}`),
  // Python
  rx('pytest|py\\.test|tox|nox|ruff\\s+check|ruff|flake8|pylint|mypy|pyright|unittest'),
  rx('python[\\d.]*\\s+(?:\\S*manage\\.py\\s+test|\\S*setup\\.py\\s+(?:build|test))'),
  // Go
  rx('go\\s+(?:test|build|vet|install)|golangci-lint\\s+run|staticcheck|gotestsum'),
  // Rust
  rx('cargo\\s+(?:\\+\\S+\\s+)?(?:test|t|build|b|check|c|clippy|nextest|bench|doc)'),
  // Java / Kotlin
  rx('mvnw?\\s+(?:.*\\s)?(?:compile|test-compile|test|package|verify|install|integration-test)'),
  rx('gradlew?\\s+(?:.*[\\s:])?(?:build|check|assemble\\w*|compile\\w*|test\\w*|lint\\w*|connected\\w*)'),
  rx('ant|javac|kotlinc|ktlint|detekt|bazel(?:isk)?\\s+(?:build|test)'),
  // .NET
  rx('dotnet\\s+(?:test|build|publish|pack|msbuild)|msbuild'),
  // C / C++
  rx('ninja|ctest|cmake(?!\\s+-[EP]\\b)|clang-tidy|cppcheck|meson\\s+(?:compile|test|setup)'),
  rx('(?:gcc|g\\+\\+|cc|c\\+\\+|clang|clang\\+\\+)(?:-\\d+)?(?!\\s(?:.*\\s)?-E\\b)'),
  // Ruby
  rx('rspec|rubocop|minitest|rails\\s+test|rake(?:\\s+(?:test|spec|build|lint|default))?(?=$|:)|rake\\s+(?:test|spec|build|lint)'),
  // PHP
  rx(`phpunit|pest|phpstan|psalm|phpcs|php\\s+artisan\\s+test|composer\\s+(?:run\\s+|run-script\\s+)?${TASK}`),
  // Swift
  rx('swift\\s+(?:build|test)|swiftlint|xcodebuild(?!.*\\s-(?:list|show))'),
  // Dart / Flutter
  rx('dart\\s+(?:test|analyze|compile)|flutter\\s+(?:test|build|analyze)'),
  // Elixir
  rx('mix\\s+(?:test|compile|credo|dialyzer)'),
  // Scala
  rx('sbt\\s+.*\\b(?:test\\w*|compile|package|assembly)|mill\\s+.*\\b(?:test|compile)|scalac|scalafmt'),
];

const RUNNERS = [
  /^\w+=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+/, // FOO=bar
  /^(?:npx|bunx|pnpx)\s+(?:(?:--yes|-y|--no-install)\s+)?/,
  /^(?:npm|pnpm|yarn)\s+exec\s+(?:--\s+)?/,
  /^yarn\s+(?=(?:jest|vitest|mocha|tsc|eslint|webpack|playwright|cypress)\b)/,
  /^bundle\s+exec\s+/,
  /^(?:poetry|uv|pipenv|pdm|hatch)\s+run\s+/,
  /^python[\d.]*\s+-m\s+/,
];

function normalize(command) {
  let c = command.trim();
  for (let i = 0, changed = true; changed && i < 10; i++) {
    changed = false;
    for (const r of RUNNERS) {
      const next = c.replace(r, '');
      if (next !== c) { c = next; changed = true; }
    }
  }
  // ./gradlew, node_modules/.bin/jest, C:/x/mvnw.cmd -> bare tool name
  return c.replace(/^[^\s"'=]*[\\/](?=[^\s\\/])/, '').replace(/^([\w.+-]+?)\.(?:cmd|bat|exe)(?=\s|$)/i, '$1');
}

// make runs anything, including servers, so only build and test targets count.
function isMake(command) {
  const [tool, ...args] = command.split(/\s+/);
  if (!/^g?make$/.test(tool)) return false;
  const goals = [];
  for (let i = 0; i < args.length; i++) {
    if (/^-[CfIoW]$/.test(args[i]) || (args[i] === '-j' && /^\d+$/.test(args[i + 1] || ''))) i++;
    else if (!args[i].startsWith('-') && !args[i].includes('=') && args[i] !== '2>&1') goals.push(args[i]);
  }
  const ok = /^(?:all|build|tests?|check|lint|compile|install|clean|ci|verify)(?:$|[-_:./])|[-_](?:tests?|build|check|lint)$/;
  return goals.every((g) => ok.test(g));
}

// True only for one plain command: no pipes, chains, redirects, subshells or comments.
function isSimple(command) {
  if (/[\r\n]/.test(command)) return false;
  let quote = '';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote === "'") { if (ch === "'") quote = ''; continue; }
    if (ch === '\\') { if (++i >= command.length) return false; continue; }
    if (ch === '`' || (ch === '$' && command[i + 1] === '(')) return false;
    if (quote === '"') { if (ch === '"') quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    const start = i === 0 || /\s/.test(command[i - 1]);
    if (start && /^2>&1(?:\s|$)/.test(command.slice(i))) { i += 3; continue; }
    if ('|;&<>()'.includes(ch) || (ch === '#' && start)) return false;
  }
  return quote === '';
}

// sqlcmd is trimmed only when it runs script files. Typed queries (-Q, -q) are left
// alone, and so is -h -1: without headers, the filter cannot recognize result rows.
function isSqlScript(c) {
  const flags = c.replace(/"[^"]*"|'[^']*'/g, 'x');
  return /\s(?:-i|--input-file[=\s])/.test(flags) && !/\s(?:-[Qq]|--(?:initial-)?query)/.test(flags) && !/\s(?:-h|--headers[=\s])\s*-1/.test(flags);
}
const isSqlcmd = (c) => /^sqlcmd(?=\s|$)/i.test(c);

const WATCH = /(?:^|\s)--(?:watch(?:All|-all)?|continuous|pdb)(?!\S*=false)(?=$|[\s=])|(?:^|[\s:._-])watch(?=$|[\s:])|\s~/;
const SHORT_WATCH = /^(?:tsc|mocha|rollup|webpack|jest-watch)\s(?:.*\s)?-w(?=\s|$)|^gradlew?\s(?:.*\s)?-t(?=\s|$)/;
const INFO = /(?:^|\s)(?:--version|--help|-h)(?=\s|$)/;
const JSON_OUTPUT = /[\s=-]json(?=\s|$)/; // machine-readable output must stay intact

const NO_WATCH = /(?:^|\s)--(?:no-watch(?:All|-all)?|watch(?:All|-all)?[=\s]false)(?=\s|$)/g;

// Does this command text start a watcher, which never ends by itself?
function watches(text) {
  const s = text.replace(NO_WATCH, ' ');
  if (WATCH.test(s) || s.split(/&&|\|\||[;&|]/).some((part) => SHORT_WATCH.test(normalize(part)))) return true;
  if (/\bnodemon\b/.test(s)) return true;
  if (/\bkarma\s+start\b/.test(s) && !/--single-run(?!=false)/.test(s)) return true;
  if (s !== text) return false; // watching was turned off explicitly
  return /\bng\s+(?:test|t)\b/.test(s) || (/\breact-scripts\s+test\b/.test(s) && !/\bCI=(?!false)\S/.test(s));
}

function findPackage(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const file = path.join(d, 'package.json');
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (d === path.dirname(d)) return null;
  }
}

const SCRIPT = /(?:^|[\s;&|(])(?:npm|pnpm|yarn|bun)\s+(?:run\s+|run-script\s+)?([\w:.-]+)([^;&|]*)/g;

// "npm test" may start a watcher inside package.json, so follow scripts to what they run.
function scriptWatches(text, scripts, depth = 0) {
  if (depth > 5) return true;
  for (const [, name, args] of text.matchAll(SCRIPT)) {
    const key = name === 't' ? 'test' : name;
    for (const k of ['pre' + key, key, 'post' + key]) {
      if (typeof scripts[k] !== 'string') continue;
      const body = k === key ? scripts[k] + args.replace(/\s--(?=\s)/, '') : scripts[k];
      if (watches(body) || scriptWatches(body, scripts, depth + 1)) return true;
    }
  }
  return false;
}

// Checks what a JavaScript command really runs. If that cannot be worked out, assume it watches.
function hiddenWatch(command, cwd) {
  const c = normalize(command);
  if (!cwd || !/^(?:npm|pnpm|yarn|bun|nx|turbo)\s/.test(c)) return false;
  const runsScript = !/^(?:nx|turbo)\s/.test(c);
  // These run scripts from another package.json.
  if (runsScript && /\s(?:-w|-ws|-r|-C|-F|--(?:workspaces?|prefix|filter|recursive|dir|cwd))(?=[\s=]|$)/.test(c)) return true;
  try {
    const pkg = findPackage(cwd);
    if (!pkg) return false;
    if (runsScript) {
      const ci = /\bCI=(?!false)\S/.exec(command);
      const scripts = pkg.scripts || {};
      return scriptWatches(c, ci ? Object.fromEntries(Object.entries(scripts).map(([k, v]) => [k, 'CI=1 ' + v])) : scripts);
    }
    // nx test on Karma watches unless told not to.
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    return 'karma' in deps && /\btest\b/.test(c) && c.replace(NO_WATCH, ' ') === c;
  } catch { return true; }
}

function shouldTrim(command, env = process.env, cwd = '') {
  if (typeof command !== 'string' || env.TOKEN_TRIM === '0' || /^\s*TOKEN_TRIM=0\s/.test(command)) return false;
  if (!isSimple(command)) return false;
  const c = normalize(command);
  if (watches(c) || hiddenWatch(command, cwd) || INFO.test(c) || JSON_OUTPUT.test(c)) return false;
  if (isSqlcmd(c)) return isSqlScript(c);
  const extra = (env.TOKEN_TRIM_EXTRA || '').split(',').map((s) => s.trim()).filter(Boolean);
  const hasPrefix = (s, p) => s.startsWith(p) && (s.length === p.length || /[\s:]/.test(s[p.length]));
  return COMMANDS.some((r) => r.test(c)) || isMake(c) ||
    extra.some((p) => hasPrefix(c, p) || hasPrefix(command.trim(), p));
}

const quote = (s) => "'" + s.replace(/'/g, "'\\''") + "'";
const slashes = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

function wrap(command, session, env = process.env) {
  const c = command.trim().replace(/\s+2>&1$/, '');
  let filter = 'node ' + quote(slashes(path.join(__dirname, 'filter.js')));
  if (isSqlcmd(normalize(c))) filter += ' --sql';
  if (enabled(env) && env.CLAUDE_PLUGIN_DATA) {
    const id = String(session || '').replace(/[^\w-]/g, '') || 'unknown';
    filter += ` ${quote(slashes(env.CLAUDE_PLUGIN_DATA))} ${id}`;
  }
  return `(set -o pipefail; ${c} 2>&1 | ${filter})`;
}

function decide(input, env = process.env) {
  const tool = input && input.tool_input;
  if (!tool || input.tool_name !== 'Bash' || tool.run_in_background || !shouldTrim(tool.command, env, input.cwd)) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: 'token-trim will shorten the output of: ' + tool.command.trim(),
      updatedInput: { ...tool, command: wrap(tool.command, input.session_id, env) },
    },
  };
}

if (require.main === module) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { text += d; });
  process.stdin.on('end', () => {
    try {
      const result = decide(JSON.parse(text));
      if (result) process.stdout.write(JSON.stringify(result));
    } catch { /* leave the command unchanged */ }
  });
}

module.exports = { shouldTrim, wrap, decide };

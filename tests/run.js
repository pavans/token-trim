'use strict';
// Run with: node tests/run.js [unit|languages]   (default: both)
// Builds small failing projects in a temporary folder and compares raw and trimmed output.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { shouldTrim, wrap, decide } = require('../hooks/trim');
const { trimText, safeTrim } = require('../hooks/filter');
const { outputSize } = require('../hooks/usage');
const { append, read } = require('../hooks/store');
const { report } = require('../scripts/report');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'token-trim-test-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

const only = process.argv[2] || '';
if (!['', 'unit', 'languages'].includes(only)) { console.error('Usage: node tests/run.js [unit|languages]'); process.exit(2); }

let failed = 0;
function check(name, fn) {
  if (only === 'languages') return;
  try { fn(); console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').slice(0, 6).join('\n      ')); }
}
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const noise = (n, f = (i) => `step ${i} finished`) => range(n, f).join('\n');
const env = (extra) => ({ ...process.env, NODE_TEST_CONTEXT: undefined, CLAUDE_PLUGIN_DATA: undefined, COMPOSER_ALLOW_SUPERUSER: '1', ...extra });
const sh = (cmd, cwd = tmp) => spawnSync('bash', ['-c', cmd], { cwd, env: env(), encoding: 'utf8', maxBuffer: 1 << 28, timeout: 300000 });
const M = 'MARKER_7f3a';

const shAsync = (cmd, cwd) => new Promise((resolve) => {
  const p = spawn('bash', ['-c', cmd], { cwd, env: env(), timeout: 300000 });
  let stdout = '';
  p.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
  p.stderr.resume();
  p.on('close', (status) => resolve({ stdout, status }));
});

// ---------- Which commands are matched ----------
const yes = `npm test|npm run build|npm run test:unit|npm t|pnpm lint|yarn test|yarn jest|bun test|npx jest src|./node_modules/.bin/eslint .
tsc --noEmit|vitest run|npm test -w pkg|CI=1 npm test|npm test 2>&1|npm exec -- eslint .|playwright test
pytest -v|python -m pytest|python3 -m unittest|uv run pytest|mypy src|ruff check .|tox
go test ./...|go test -v -run "A|B" ./...|go build|golangci-lint run|cargo test|cargo +nightly clippy|cargo build --release
mvn test|mvn -q clean verify|./mvnw package|mvnw.cmd test|gradle build|./gradlew :app:assembleDebug|./gradlew --info test|gradle test
dotnet test|dotnet build|make|make -j 8|make -C sub test|make CC=gcc all|cmake --build build|cmake -S . -B build|ninja|ctest|gcc -c a.c|g++ a.cpp
bundle exec rspec|rake|rake test|bin/rails test|rubocop|vendor/bin/phpunit|composer test|php artisan test
swift build|swift test|xcodebuild -scheme A test|dart test|flutter test|mix test|MIX_ENV=test mix compile|sbt test|sbt "testOnly a.B"|mill app.test`;
// split on "|" but not inside quotes
const list = (s) => s.split('\n').flatMap((l) => l.match(/(?:"[^"]*"|[^|"])+/g)).map((x) => x.trim());
for (const c of list(yes)) check('matches: ' + c, () => assert.equal(shouldTrim(c, {}), true));

const no = ['npm test | tail', 'cd a && mvn test', 'npm test; ls', 'npm test || true', 'npm test &', 'npm test > out.txt',
  'npm test # note', 'npm test\nls', 'cat <<E\nE', 'npm test $(ls)', 'npm test `ls`', 'npm test "unclosed', '(npm test)', 'npm test \\',
  'npm test -- --watch', 'jest --watchAll', 'tsc -w', 'tsc --watch', 'npm run test:watch', 'cargo watch', 'dotnet watch test', 'sbt ~test', 'gradle -t build',
  'npm start', 'npm run dev', 'npm install', 'make run', 'make dev', 'cmake -E copy a b', 'gcc -E a.c', 'jest --version', 'mvn --help',
  'jest --json', 'go test -json ./...', 'eslint -f json .', 'cargo build --message-format=json', 'ls', 'git status', 'echo npm test', 'makefoo', 'sbt',
  'TOKEN_TRIM=0 npm test', '', undefined];
for (const c of no) check('unchanged: ' + JSON.stringify(c), () => assert.equal(shouldTrim(c, {}), false));

check('--watch=false is still trimmed', () => assert(shouldTrim('ng build --watch=false', {})));
// Watchers hidden behind package.json scripts
const project = (name, pkg) => {
  const d = path.join(tmp, name);
  fs.mkdirSync(path.join(d, 'src'), { recursive: true });
  fs.writeFileSync(path.join(d, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg));
  return path.join(d, 'src'); // hooks may run from a subfolder
};
const scripts = project('scripts', { scripts: {
  test: 'ng test', 'test:once': 'ng test --watch=false', 'test:nowatch': 'ng test --no-watch', 'test:jest': 'jest --watch', 'test:run': 'jest',
  'test:nested': 'npm run lint && yarn test:jest', 'test:loop': 'npm run test:loop', 'test:cra': 'react-scripts test', 'test:karma': 'karma start',
  'test:karma1': 'karma start --single-run', 'test:pre': 'jest', 'pretest:pre': 'tsc -w', lint: 'eslint .', build: 'ng build', 'build:w': 'tsc -p . -w' } });
for (const c of ['npm test', 'npm t', 'yarn test', 'pnpm run test', 'npm run test:jest', 'npm run test:nested', 'npm run test:loop', 'npm run test:cra',
  'npm run test:karma', 'npm run test:pre', 'npm run build:w', 'npm run test:run -- --watch', 'npm test -w pkg', 'npm test --prefix app']) {
  check('hidden watch, unchanged: ' + c, () => assert.equal(shouldTrim(c, {}, scripts), false));
}
for (const c of ['npm test -- --watch=false', 'npm test -- --no-watch', 'npm run test:once', 'npm run test:nowatch', 'npm run test:run', 'npm run lint',
  'npm run build', 'npm run test:karma1', 'CI=1 npm run test:cra', 'npm run test:missing', 'mvn test']) {
  check('no watch, trimmed: ' + c, () => assert.equal(shouldTrim(c, {}, scripts), true));
}
check('nx test: only Karma projects are treated as watching', () => {
  const karma = project('karma', { devDependencies: { karma: '6' } });
  const jest = project('jest', { devDependencies: { jest: '30' } });
  assert(!shouldTrim('npx nx test app', {}, karma)); assert(shouldTrim('nx test app --watch=false', {}, karma));
  assert(shouldTrim('nx build app', {}, karma)); assert(shouldTrim('npx nx test app', {}, jest));
});
check('unreadable package.json: unchanged', () => assert(!shouldTrim('npm test', {}, project('broken', '{oops'))));
check('hook uses the session folder', () => {
  const run = (command) => spawnSync('node', [path.join(__dirname, '../hooks/trim.js')], { input: JSON.stringify({ tool_name: 'Bash', cwd: scripts, tool_input: { command } }), env: env({ TOKEN_TRIM: undefined }), encoding: 'utf8' }).stdout;
  assert.equal(run('npm test'), ''); assert.match(run('npm run lint'), /filter\.js/);
});

check('TOKEN_TRIM_EXTRA adds prefixes', () => {
  const e = { TOKEN_TRIM_EXTRA: 'just ci, ./build.sh' };
  assert(shouldTrim('just ci', e)); assert(shouldTrim('./build.sh --all', e));
  assert(!shouldTrim('just cider', e)); assert(!shouldTrim('just ci | tail', e)); assert(!shouldTrim('just ci', {}));
});
check('hook asks, never allows, and keeps other input fields', () => {
  const r = decide({ tool_name: 'Bash', session_id: 's1', tool_input: { command: 'npm test', timeout: 5 } }, {}).hookSpecificOutput;
  assert.equal(r.permissionDecision, 'ask'); assert.equal(r.updatedInput.timeout, 5);
  assert.match(r.updatedInput.command, /^\(set -o pipefail; npm test 2>&1 \| node '.*filter\.js'\)$/);
});
check('background commands are unchanged', () => assert.equal(decide({ tool_name: 'Bash', tool_input: { command: 'npm test', run_in_background: true } }, {}), null));
check('bad hook input: no output, exit 0', () => {
  const r = spawnSync('node', [path.join(__dirname, '../hooks/trim.js')], { input: '{oops', encoding: 'utf8' });
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
});

// ---------- Filter ----------
const sample = (mid) => `${noise(150)}\n${mid}\n${noise(150)}\n`;
const kept = (name, mid) => check('keeps: ' + name, () => { const o = trimText(sample(mid)); assert(o.includes(M), 'marker lost'); assert(o.length < sample(mid).length); });
kept('go location line', `    a_test.go:3: value was ${M}`);
// Sample text, not live output.
kept('Python traceback (sample)', `Traceback (most recent call last):\n  File "a.py", line 1, in <module>\n    f()\n${range(6, (i) => `  File "b.py", line ${i}, in f\n    g(${i})`).join('\n')}\nKeyboardInterrupt: ${M}`);
kept('pytest assertion (sample)', `>       assert a == b\nE       ${M}`);
kept('.NET build error (sample)', `Program.cs(12,5): ${M}`);
kept('Java exception (sample)', `java.lang.IllegalStateException: ${M}\n\tat com.a.B.c(B.java:3)`);
kept('jest expected/received (sample)', `    Expected: 1\n    Received: ${M}`);
kept('carriage-return progress', `10%\r20%\rError: ${M}`);
check('hides passing tests named after errors', () => assert(!trimText(sample('--- PASS: TestError (0.00s)')).includes('TestError')));
check('hides "0 errors"', () => assert(!trimText(sample('0 errors, 0 warnings here')).includes('0 errors')));
check('hides library stack frames', () => assert(!trimText(sample(noise(50, (i) => `\tat org.junit.X.y(X.java:${i})`))).includes('org.junit')));
kept('SQL Server error (sample)', `Msg 208, Level 16, State 1, Server DB1, Line 3\nInvalid object name '${M}'.`);
kept('stored procedure error (sample)', `Msg 50000, Level 16, State 1, Server DB1, Procedure dbo.SaveOrder, Line 12\n${M}`);
kept('stored procedure missing object (sample)', `The module 'p' depends on the missing object '${M}'. The module will still be created; however, it cannot run successfully until the object exists.`);
kept('renamed object caution (sample)', `Caution: Changing any part of an object name could break scripts and stored procedures. ${M}`);
const rowsAffected = noise(150, (i) => `\n(${i} rows affected)`);
const table = (end) => `id   name\n---- ----------\n${noise(120, (i) => `${i}    row_${i}_`)}\n${end}`;
check('sqlcmd: keeps every SELECT row, hides row counts', () => {
  for (const end of ['\n(120 rows affected)', '']) { // the second is SET NOCOUNT ON
    const text = `${rowsAffected}\n${table(end)}\n${rowsAffected}\n`;
    const o = trimText(text, true);
    for (let i = 1; i <= 120; i++) assert(o.includes(`row_${i}_`), 'lost row ' + i);
    assert(o.includes('id   name')); assert(o.length < text.length / 1.5);
  }
});
check('sqlcmd: two results in a row are both complete', () => {
  const o = trimText(`${rowsAffected}\n${table('\n(120 rows affected)')}\n${table('')}\n${rowsAffected}\n`, true);
  assert.equal(o.match(/row_\d+_/g).length, 240);
});
check('sqlcmd: only script files are trimmed', () => {
  for (const c of ['sqlcmd -S x -b -i a.sql', 'sqlcmd -ia.sql', 'sqlcmd.exe -S x -i "C:/my files/a.sql"']) {
    assert(shouldTrim(c, {}), c); assert.match(wrap(c, 's', {}), /filter\.js' --sql\)$/);
  }
  for (const c of ['sqlcmd', 'sqlcmd -S x -Q "select 1"', 'sqlcmd -Q "exec p -i"', 'sqlcmd -q "x" -i a.sql', 'sqlcmd -i a.sql -h -1', 'sqlcmd -i a.sql -h-1', 'sqlcmd -I']) {
    assert(!shouldTrim(c, {}), c); assert(!shouldTrim(c, { TOKEN_TRIM_EXTRA: 'sqlcmd' }), c + ' with EXTRA');
  }
});
check('sqlcmd: the whole path works, with usage log and exit status', () => {
  const bin = path.join(tmp, 'bin');
  const d = path.join(tmp, 'sqldata');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'out.txt'), `${rowsAffected}\nMsg 547, Level 16, State 0, Server DB1, Line 2\n${M}\n${rowsAffected}\n`);
  fs.writeFileSync(path.join(bin, 'sqlcmd'), '#!/bin/bash\ncat "$(dirname "$0")/out.txt"\nexit 1\n', { mode: 0o755 });
  const r = sh(`PATH="$PWD/bin:$PATH"; ${wrap('sqlcmd -b -i a.sql', 's1', { CLAUDE_PLUGIN_DATA: d })}`);
  assert.equal(r.status, 1); assert(r.stdout.includes(M)); assert(r.stdout.includes('lines hidden')); assert.equal(read(d)[0].a, r.stdout.length);
});
check('no recognized error: longer tail, and says so', () => {
  const o = trimText(noise(300));
  assert(o.includes('step 261 ')); assert(!o.includes('step 260 ')); assert(o.includes('no error lines recognized'));
  assert(!trimText(sample(`Error: ${M}`)).includes('no error lines'));
});
check('caps warnings and says so', () => { const o = trimText(noise(300, (i) => `warning ${i}`)); assert(/\d+ warnings hidden/.test(o)); });
check('eslint error keeps its file name', () => assert(trimText(sample(`/a/${M}.js\n${noise(60, (i) => `  ${i}:1  warning  w`)}\n  99:1  error  bad`)).includes(M)));
check('under 100 lines is unchanged', () => { const t = noise(99) + '\n'; assert.equal(trimText(t), t); });
check('filter failure returns raw text', () => assert.equal(safeTrim('abc', () => { throw new Error('x'); }), 'abc'));
check('passing run shrinks, exit 0', () => { const r = sh(wrap(`node -e "for(let i=0;i<5000;i++)console.log('ok '+i)"`, 's', {})); assert.equal(r.status, 0); assert(r.stdout.length < 2000); });
check('very large output (300,000 lines)', () => {
  const r = sh(wrap(`node -e "for(let i=0;i<3e5;i++)console.log(i==1e5?'Error: ${M}':'line '+i);process.exitCode=7"`, 's', {}));
  assert.equal(r.status, 7); assert(r.stdout.includes(M)); assert(r.stdout.length < 5000);
});
check('over 64 MB passes through complete', () => {
  const r = sh(wrap(`node -e "const s='x'.repeat(1023);let i=0;(function f(){while(i<70000){i++;if(!process.stdout.write(s+String.fromCharCode(10)))return process.stdout.once('drain',f)}})()"`, 's', {}));
  assert.equal(r.status, 0); assert.equal(r.stdout.length, 70000 * 1024);
});
// Windows ends processes without a signal the filter could catch.
if (process.platform !== 'win32') check('terminated filter prints what it has', () => {
  const r = sh(`{ echo "partial ${M}"; sleep 3; } | node '${path.join(__dirname, '../hooks/filter.js')}' & sleep 1; kill -TERM $!; wait $!; echo "status $?"`);
  assert(r.stdout.includes(M)); assert(r.stdout.includes('status 0'));
});

// ---------- Release
check('versions agree in plugin.json, package.json and CHANGELOG.md', () => {
  const file = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const { version } = JSON.parse(file('.claude-plugin/plugin.json'));
  assert.equal(JSON.parse(file('package.json')).version, version);
  assert.equal(/^## \[(.+?)\]/m.exec(file('CHANGELOG.md'))[1], version);
});

// ---------- Usage report ----------
const hook = (file, input, extra) => spawnSync('node', [path.join(__dirname, '../hooks', file)], { input: JSON.stringify(input), env: env(extra), encoding: 'utf8' });
const files = (d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('') : '');
check('usage totals match known inputs; no contents logged', () => {
  const d = path.join(tmp, 'data1');
  const e = { CLAUDE_PLUGIN_DATA: d };
  const a = hook('usage.js', { session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'SECRETCMD' }, tool_response: { stdout: 'SECRET'.repeat(50), stderr: '', interrupted: false, isImage: false } }, e);
  assert.equal(a.stdout + a.stderr, ''); assert.equal(a.status, 0);
  hook('usage.js', { session_id: 's1', hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', error: 'x'.repeat(100) }, e);
  hook('usage.js', { session_id: 's2', hook_event_name: 'PostToolUse', tool_name: 'Read', tool_response: { type: 'text', file: { content: 'y'.repeat(1000) } } }, e);
  const log = files(d);
  assert(!/SECRET|yyy|xxx/.test(log));
  const [now, all] = report(d, 's1').split('## Last');
  assert(now.includes('| Bash | 2 | 400 | 100 | 100.0% |'), now); assert(!now.includes('Read')); assert(all.indexOf('Read') < all.indexOf('Bash'));
});
check('trim records before and after', () => {
  const d = path.join(tmp, "data 2's");
  const r = sh(wrap(`node -e "for(let i=0;i<500;i++)console.log('line '+i)"`, 's1', { CLAUDE_PLUGIN_DATA: d }));
  const [e] = read(d);
  assert.equal(e.b, 4390); assert.equal(e.a, r.stdout.length); assert.match(report(d, 's1'), /1 commands, 4,390 characters before/);
});
check('damaged or missing log is not an error', () => {
  const d = path.join(tmp, 'data3');
  assert.match(report(d, 's'), /Nothing recorded/);
  append(d, { s: 's', k: 'tool', n: 'Read', c: 40 });
  fs.appendFileSync(path.join(d, fs.readdirSync(d)[0]), '{broken\nnull\n');
  assert.match(report(d, 's'), /\| Read \| 1 \| 40 \|/);
});
check('logs older than 30 days are deleted', () => {
  const d = path.join(tmp, 'data4');
  append(d, { k: 'tool' }, Date.now() - 40 * 86400000); append(d, { k: 'tool' });
  assert.equal(fs.readdirSync(d).length, 1);
});
check('TOKEN_TRIM_USAGE=0 writes nothing', () => {
  const d = path.join(tmp, 'data5');
  const e = { CLAUDE_PLUGIN_DATA: d, TOKEN_TRIM_USAGE: '0' };
  hook('usage.js', { tool_name: 'Read', tool_response: 'abc' }, e);
  assert(!wrap('npm test', 's', e).includes(d)); assert(!fs.existsSync(d));
});
check('edits do not count the original file', () => assert(outputSize({ tool_name: 'Edit', tool_response: { filePath: 'a', originalFile: 'z'.repeat(999) } }) < 10));

// ---------- Real tools ----------
const N = 150;
const MID = 75;
const LANGS = [
  { name: 'JavaScript (node --test)', tools: ['npm'], cmd: 'npm test', files: {
    'package.json': '{"scripts":{"test":"node --test --test-reporter=spec"}}',
    'a.test.js': `const t=require('node:test');${range(N, (i) => `t('case ${i}',()=>{${i === MID ? `throw new Error('${M}')` : ''}});`).join('\n')}` } },
  { name: 'TypeScript (tsc)', tools: ['npm', 'tsc'], cmd: 'npm run build', files: {
    'package.json': '{"scripts":{"build":"node steps.js && tsc --noEmit --listFiles a.ts"}}',
    'steps.js': `for(let i=0;i<${N};i++)console.log('step '+i)`, 'a.ts': `const ${M}: number = "x";\nexport {};\nlet b: ${M}_type;\n` } },
  { name: 'Go (go test -v)', tools: ['go'], cmd: 'go test -v ./...', files: {
    'go.mod': 'module a\n', 'a_test.go': `package a\nimport "testing"\n${range(N, (i) => `func TestCase${i}(t *testing.T) {${i === MID ? ` t.Errorf("value was ${M}") ` : ''}}`).join('\n')}\n` } },
  { name: 'Rust (cargo test)', tools: ['cargo'], cmd: 'cargo test', files: {
    'Cargo.toml': '[package]\nname="a"\nversion="0.1.0"\nedition="2021"\n',
    'src/lib.rs': range(N, (i) => `#[test] fn case_${i}() {${i === MID ? ` panic!("${M}"); ` : ''}}`).join('\n') } },
  { name: 'Java (gradle build)', tools: ['gradle', 'java'], cmd: 'gradle build --console=plain --no-daemon --continue', files: {
    'settings.gradle': "rootProject.name='a'\n",
    'build.gradle': `plugins { id 'java' }\n${range(N, (i) => `tasks.register('step${i}') { doLast { println 'step ${i}' } }`).join('\n')}\ntasks.named('compileJava') { dependsOn(${range(MID, (i) => `'step${i}'`).join(',')}) }\ntasks.named('build') { dependsOn(${range(N, (i) => `'step${i}'`).join(',')}) }\n`,
    'src/main/java/A.java': `class A { int x = ${M}; }\n` } },
  { name: 'Java (mvn test)', tools: ['mvn', 'java'], cmd: 'mvn -B test', files: {
    'pom.xml': '<project><modelVersion>4.0.0</modelVersion><groupId>a</groupId><artifactId>a</artifactId><version>1</version><properties><maven.compiler.source>17</maven.compiler.source><maven.compiler.target>17</maven.compiler.target><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties><dependencies><dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version><scope>test</scope></dependency></dependencies></project>',
    'src/test/java/ATest.java': `import org.junit.*;\npublic class ATest {\n${range(N, (i) => `@Test public void case${i}() { System.out.println("case ${i}"); ${i === MID ? `Assert.fail("${M}");` : ''} }`).join('\n')}\n}\n` } },
  { name: 'C (make)', tools: ['make', 'gcc'], cmd: 'make -k', files: {
    Makefile: `all: ${range(N, (i) => `f${i}.o`).join(' ')}\n%.o: %.c\n\tgcc -c $< -o $@\n`,
    ...Object.fromEntries(range(N, (i) => [`f${i}.c`, i === MID ? `int f(void) { return ${M}; }\n` : `int f${i};\n`])) } },
  { name: 'C++ (cmake --build)', tools: ['cmake', 'g++', 'make'], setup: 'cmake -S . -B build -G "Unix Makefiles"', cmd: 'cmake --build build -- -k', files: {
    'CMakeLists.txt': `cmake_minimum_required(VERSION 3.10)\nproject(a CXX)\nadd_library(a ${range(N, (i) => `f${i}.cpp`).join(' ')})\n`,
    ...Object.fromEntries(range(N, (i) => [`f${i}.cpp`, i === MID ? `int f() { return ${M}; }\n` : `int f${i};\n`])) } },
  { name: 'Ruby (rake test)', tools: ['rake', 'ruby'], cmd: 'rake test', files: {
    Rakefile: "task :test do\n  sh 'ruby a_test.rb -v'\nend\n",
    'a_test.rb': `require 'minitest/autorun'\nclass A < Minitest::Test\n${range(N, (i) => `def test_${i}; ${i === MID ? `flunk '${M}'` : 'assert true'}; end`).join('\n')}\nend\n` } },
  { name: 'PHP (composer test)', tools: ['composer', 'php'], cmd: 'composer test', files: {
    'composer.json': '{"scripts":{"test":"php t.php"}}',
    't.php': `<?php\n$bad = 0;\nfor ($i = 1; $i <= ${N}; $i++) {\n  if ($i == ${MID}) { fwrite(STDOUT, new Exception('${M}') . "\\n"); $bad = 1; } else echo "case $i ok\\n";\n}\nexit($bad);\n` } },
];
const has = (t) => spawnSync('bash', ['-c', `command -v ${t}`]).status === 0;
const rows = [['Language', 'Chars before', 'Chars after', 'Saved', 'Exit before', 'Exit after', 'Marker before', 'Marker after', 'Result']];
const untested = (name, why) => [name, '-', '-', '-', '-', '-', '-', '-', `not tested (${why})`];
async function testLang(l) {
  const missing = l.tools.filter((t) => !has(t));
  if (missing.length) return untested(l.name, missing.join(', ') + ' not installed');
  const dir = path.join(tmp, 'p' + LANGS.indexOf(l));
  const run = async (cmd) => {
    // A fresh copy each time, so caches cannot change the second run.
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [f, text] of Object.entries(l.files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
    if (l.setup) await shAsync(l.setup, dir);
    return shAsync(cmd, dir);
  };
  if (l.name.includes('mvn')) await run(l.cmd); // download dependencies first
  const raw = await run(`${l.cmd} 2>&1`);
  if (!raw.stdout.includes(M) || raw.stdout.split('\n').length < 100) {
    if (process.env.DEBUG) console.log(raw.stdout.slice(-3000));
    return untested(l.name, 'marker not in long raw output');
  }
  assert(shouldTrim(l.cmd, {}), l.cmd);
  const cut = await run(wrap(l.cmd, 's', {}));
  if (process.env.DEBUG) console.log(cut.stdout);
  const ok = cut.stdout.includes(M) && cut.status === raw.status && raw.status !== 0 && cut.stdout.length < raw.stdout.length;
  if (!ok) failed++;
  return [l.name, raw.stdout.length, cut.stdout.length, Math.round((1 - cut.stdout.length / raw.stdout.length) * 100) + '%', raw.status, cut.status, 'yes', cut.stdout.includes(M) ? 'yes' : 'NO', ok ? 'PASS' : 'FAIL'];
}

function finish() {
  console.log(failed ? `\n${failed} FAILED` : '\nAll checks passed');
  process.exitCode = failed ? 1 : 0;
}

async function main() {
  if (only === 'unit') { finish(); return; }
  // At most three toolchains at once, to keep the machine responsive.
  const queue = [...LANGS.entries()];
  const results = [];
  await Promise.all(range(3, async () => { while (queue.length) { const [i, l] = queue.shift(); results[i] = await testLang(l); } }));
  rows.push(...results);
  rows.push(untested('Python', 'sample text only'));
  for (const [n, t] of [['Kotlin', 'kotlinc'], ['.NET', 'dotnet'], ['Swift', 'swift'], ['Dart', 'dart'], ['Elixir', 'mix'], ['Scala', 'sbt']]) rows.push(untested(n, has(t) ? 'no fixture yet' : t + ' not installed'));
  console.log('\n' + rows.map((r, i) => '| ' + r.join(' | ') + ' |' + (i ? '' : '\n|' + r.map(() => '---|').join(''))).join('\n'));
  finish();
}
main();

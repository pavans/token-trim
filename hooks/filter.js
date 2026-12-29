'use strict';
// Reads command output on stdin and prints a shorter version.
// Usage: node filter.js [--sql] [log folder] [session id]
// Always exits 0, so the wrapper's pipefail reports the real command's status.
const { append } = require('./store');

const MIN_LINES = 100;
const BEFORE = 1;
const AFTER = 3;
const HEAD = 5;
const TAIL = 15;
const TAIL_NO_ERRORS = 40; // show more when no error line was recognized
const MAX_WARNINGS = 30;
const MAX_FRAMES = 10;
const MAX_BYTES = 64 * 1024 * 1024; // beyond this, stop buffering and pass through

const LOCATION = /[\w.\/\\-]+\.\w+:\d+/;
const LOCATION_OTHER = /File ".+", line \d+|[\w.\/\\-]+\.\w+\(\d+(?:,\d+)?\)|\.\w+ on line \d+/;
const ERROR = new RegExp([
  '\\b(?:errors?|err!|fail(?:ed|ure|ures|s|ing)?|fatal|panic(?:ked)?|exceptions?|traceback|assert\\w*|abort(?:ed)?|crash(?:ed)?|killed)\\b',
  '\\w(?:Error|Exception|Failure)\\b',
  '\\b(?:cannot|can\'t|could not|unable to|undefined|unresolved|not found|no such|denied|segmentation fault|timed out|mismatch\\w*|not ok)\\b',
  '^\\s*(?:expected|received|actual|got|want|left|right)\\b\\s*[:=]',
  '^Msg \\d+, Level \\d+', // SQL Server
  '^E\\s', '[✕✗✖✘×●]',
].join('|'), 'i');
const WARNING = /\bwarn(?:ing|ings)?\b|^Caution:/i;
// "0 errors" and "Failures: 0" are good news.
const ZERO = /\b(?:0|no)\s+(?:\w+\s+)?(?:errors?|failures?|failed|failing|warnings?)\b|\b(?:errors?|failures?|failed|fail|warnings?)\s*[:=]\s*0\b/gi;
const ADDRESS = /\bhttps?:\/\/\S+|\b\d+(?:\.\d+){3}(?::\d+)?|\blocalhost:\d+/g;
// Passing tests and progress lines, whose names may contain words like "error".
const NOISE = new RegExp([
  '^\\s*[✓✔√]', '^\\s*ok \\d+\\b', '^ok\\s+\\S+\\s+(?:[\\d.]+s|\\(cached\\))', '^\\s*PASS\\b', '^\\s*--- PASS',
  '^=== (?:RUN|PAUSE|CONT|NAME)', '^test .* \\.\\.\\. ok$', '^\\S+::\\S.* PASSED\\b', '^\\s*\\[\\s*(?:OK|RUN|PASSED)\\s*\\]',
  '^\\s*\\d+/\\d+ Test\\s+#\\d+: .* Passed\\b', '^\\s*\\[\\s*\\d+%\\] (?:Building|Linking|Built)',
  '^\\s*(?:Compiling|Checking|Fresh|Downloaded) \\S+ v\\d', '^(?:\\[INFO\\] )?Download(?:ing|ed)\\b',
].join('|'));
const FRAME = /^\s+at \S/;
const LIBRARY_FRAME = /\bat (?:async )?(?:java|javax|jdk|sun|kotlin|scala|org\.(?:junit|gradle|apache\.maven|hamcrest)|junit|System|Microsoft|Xunit|NUnit)[./]|node:internal|node_modules|\(node:/;
const TRACEBACK = /^(\s*)Traceback \(most recent call last\)/;
const GUTTER = /^\s*(?:>\s*)?(?:\d+\s*)?\||^\s*-->|^\s*= (?:note|help)|^\s*\^/; // source excerpts under an error
const TABLE_ROW = /^\s+\d+:\d+\s/; // eslint style, listed under a file name
const FILE_HEADER = /^\S.*\.\w+$/;

const SQL_RULE = /^-+(?:[\s,|;]+-+)*\s*$/; // the line under column names
const SQL_COUNT = /^\(\d+ rows? affected\)/;

// SELECT results are data, not noise: keep each one from its column names to its end.
function markResults(lines, mark) {
  for (let i = 1; i < lines.length; i++) {
    if (!SQL_RULE.test(lines[i])) continue;
    let blank = -1;
    let end = i + 1;
    while (end < lines.length && !SQL_COUNT.test(lines[end]) && !SQL_RULE.test(lines[end])) {
      if (blank < 0 && lines[end].trim() === '') blank = end;
      end++;
    }
    // Without a row count (SET NOCOUNT ON), a result ends at the first blank line.
    if (blank >= 0 && !SQL_COUNT.test(lines[end] || '')) end = blank;
    mark(i - 1, end);
    i = end - 1;
  }
}

// eslint-disable-next-line no-control-regex
const clean = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').replace(/\r+$/, '').replace(/^.*\r/, '');

function classify(line) {
  if (NOISE.test(line)) return '';
  if (FRAME.test(line)) return LIBRARY_FRAME.test(line) ? '' : 'frame';
  const s = line.replace(ZERO, '').replace(ADDRESS, '');
  if (ERROR.test(s)) return 'error';
  if (WARNING.test(s)) return 'warning';
  if (LOCATION.test(s) || LOCATION_OTHER.test(s)) return 'error';
  return '';
}

function trimText(text, sql = false) {
  const body = text.replace(/\r?\n$/, '');
  const lines = body.split('\n').map(clean);
  const n = lines.length;
  if (n < MIN_LINES) return text;

  const keep = new Uint8Array(n);
  const mark = (from, to) => { for (let i = Math.max(0, from); i <= Math.min(n - 1, to); i++) keep[i] = 1; };
  mark(0, HEAD - 1);
  mark(n - TAIL, n - 1);
  if (sql) markResults(lines, mark);

  let errors = 0;
  let warnings = 0;
  let hiddenWarnings = 0;
  let frames = 0;
  let header = -1;
  for (let i = 0; i < n; i++) {
    const line = lines[i];
    if (FILE_HEADER.test(line)) header = i;
    if (!FRAME.test(line)) frames = 0;
    const tb = TRACEBACK.exec(line);
    if (tb) {
      errors++;
      // Keep the whole traceback, down to the exception line at its end.
      let end = i + 1;
      while (end < n - 1 && end - i < 60 && (lines[end] === '' || lines[end].startsWith(tb[1] + ' '))) end++;
      mark(i - BEFORE, end + 1);
      continue;
    }
    const kind = classify(line);
    if (kind === 'error') {
      errors++;
      mark(i - BEFORE, i + AFTER);
      if (header >= 0 && TABLE_ROW.test(line)) keep[header] = 1;
    } else if (kind === 'warning') {
      if (++warnings <= MAX_WARNINGS) mark(i - BEFORE, i + AFTER);
      else if (!keep[i]) hiddenWarnings++;
    } else if (kind === 'frame') {
      if (++frames <= MAX_FRAMES) keep[i] = 1;
    } else if (i > 0 && keep[i - 1] && GUTTER.test(line)) {
      keep[i] = 1;
    }
  }

  if (!errors) mark(n - TAIL_NO_ERRORS, n - 1);

  const out = [];
  let kept = 0;
  for (let i = 0; i < n;) {
    if (keep[i]) { out.push(lines[i++]); kept++; continue; }
    const start = i;
    while (i < n && !keep[i]) i++;
    out.push(`[... ${i - start} lines hidden ...]`);
  }
  const more = hiddenWarnings ? `, ${hiddenWarnings} warnings hidden` : '';
  out.push(`[token-trim: showing ${kept} of ${n} lines${more}${errors ? '' : ', no error lines recognized'}. For full output, start the command with TOKEN_TRIM=0]`);
  const result = out.join('\n') + '\n';
  return result.length < text.length ? result : text;
}

// If trimming fails for any reason, the original text is returned.
function safeTrim(text, trim = trimText) {
  try { return trim(text); } catch { return text; }
}

function main() {
  const args = process.argv.slice(2);
  const sql = args[0] === '--sql';
  const [dir, session] = sql ? args.slice(1) : args;
  let chunks = [];
  let size = 0;
  let done = false;
  process.exitCode = 0;
  process.stdout.on('error', () => process.exit(0));

  const finish = (after) => {
    if (done) return;
    done = true;
    const raw = Buffer.concat(chunks);
    const text = raw.toString('utf8');
    const result = safeTrim(text, (t) => trimText(t, sql));
    if (dir && result !== text) append(dir, { s: session, k: 'trim', b: text.length, a: result.length });
    process.stdout.write(result === text ? raw : result, after);
  };

  process.stdin.on('data', (d) => {
    if (done) { process.stdout.write(d); return; }
    chunks.push(d);
    size += d.length;
    if (size > MAX_BYTES) {
      done = true;
      process.stdout.write(Buffer.concat(chunks));
      chunks = [];
    }
  });
  process.stdin.on('end', () => finish());
  process.stdin.on('error', () => finish());
  // On a timeout or interrupt, show what arrived instead of losing it.
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => finish(() => process.exit(0)));
}

if (require.main === module) main();

module.exports = { trimText, safeTrim, classify };

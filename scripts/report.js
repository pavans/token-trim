'use strict';
// Prints the usage report. Usage: node report.js <data folder> [session id]
const { read, enabled, KEEP_DAYS } = require('../hooks/store');

const num = (n) => Math.round(n).toLocaleString('en-US');
const pct = (part, whole) => (whole ? ((part / whole) * 100).toFixed(1) : '0.0') + '%';

function section(title, entries) {
  const out = [`## ${title}`, ''];
  const tools = new Map();
  let total = 0;
  let before = 0;
  let after = 0;
  let trimmed = 0;
  for (const e of entries) {
    if (e.k === 'tool' && Number.isFinite(e.c)) {
      const t = tools.get(e.n) || { calls: 0, chars: 0 };
      t.calls++;
      t.chars += e.c;
      total += e.c;
      tools.set(e.n, t);
    } else if (e.k === 'trim' && Number.isFinite(e.b) && Number.isFinite(e.a)) {
      trimmed++;
      before += e.b;
      after += e.a;
    }
  }
  if (!tools.size && !trimmed) return [...out, 'Nothing recorded yet.', ''].join('\n');
  out.push('| Tool | Calls | Characters | Tokens (estimated) | Share |', '|---|---:|---:|---:|---:|');
  for (const [name, t] of [...tools].sort((a, b) => b[1].chars - a[1].chars)) {
    out.push(`| ${name} | ${num(t.calls)} | ${num(t.chars)} | ${num(t.chars / 4)} | ${pct(t.chars, total)} |`);
  }
  out.push(`| **Total** | | ${num(total)} | ${num(total / 4)} | |`, '');
  out.push(trimmed
    ? `Trimming: ${num(trimmed)} commands, ${num(before)} characters before and ${num(after)} after. Saved ${pct(before - after, before)}, about ${num((before - after) / 4)} tokens (estimated).`
    : 'Trimming: no commands trimmed.');
  out.push('');
  return out.join('\n');
}

function report(dir, session, now = Date.now()) {
  const all = read(dir, now);
  return ['# token-trim usage', '',
    ...(enabled() ? [] : ['Logging is off (TOKEN_TRIM_USAGE=0).', '']),
    section('This session', all.filter((e) => e.s === session)),
    section(`Last ${KEEP_DAYS} days`, all),
    'Tokens are estimated as characters / 4. Only tool output is counted, not messages, replies or the system prompt.',
  ].join('\n');
}

if (require.main === module) console.log(report(process.argv[2] || '', process.argv[3]));

module.exports = { report };

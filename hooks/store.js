'use strict';
// Local usage log: one JSON-lines file per day, holding sizes and tool names only.
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 30;
const FILE = /^usage-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

const enabled = (env = process.env) => env.TOKEN_TRIM_USAGE !== '0';

function prune(dir, now = Date.now()) {
  const oldest = day(now - KEEP_DAYS * 86400000);
  for (const name of fs.readdirSync(dir)) {
    const m = FILE.exec(name);
    if (m && m[1] < oldest) fs.unlinkSync(path.join(dir, name));
  }
}

// Never throws: logging must not affect the command or tool being logged.
function append(dir, entry, now = Date.now()) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `usage-${day(now)}.jsonl`);
    const firstToday = !fs.existsSync(file);
    fs.appendFileSync(file, JSON.stringify({ t: now, ...entry }) + '\n', { mode: 0o600 });
    if (firstToday) prune(dir, now);
  } catch { /* ignore */ }
}

function read(dir, now = Date.now()) {
  const entries = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => FILE.test(n)); } catch { return entries; }
  for (const name of names) {
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      try {
        const e = JSON.parse(line);
        if (e && e.t >= now - KEEP_DAYS * 86400000) entries.push(e);
      } catch { /* skip blank or damaged lines */ }
    }
  }
  return entries;
}

module.exports = { append, read, prune, enabled, KEEP_DAYS };

'use strict';
// PostToolUse / PostToolUseFailure hook: records tool name and output size.
// Prints nothing and always exits 0.
const { append, enabled } = require('./store');

// Fields the hook receives but Claude does not read back.
const NOT_SHOWN = new Set(['originalFile', 'structuredPatch', 'oldString', 'newString', 'base64', 'bashEditDiff', 'gitDiff']);
const WRITERS = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/;

function sizeOf(value, tool) {
  if (typeof value === 'string') return value.length;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).length;
  if (Array.isArray(value)) return value.reduce((n, v) => n + sizeOf(v, tool), 0);
  if (!value || typeof value !== 'object') return 0;
  if (value.type === 'image' || value.isImage === true) return 0;
  let n = 0;
  for (const [k, v] of Object.entries(value)) {
    if (NOT_SHOWN.has(k) || (k === 'content' && WRITERS.test(tool))) continue;
    n += sizeOf(v, tool);
  }
  return n;
}

function outputSize(input) {
  if (input.hook_event_name === 'PostToolUseFailure') return sizeOf(input.error, '');
  const r = input.tool_response;
  if (input.tool_name === 'Bash' && r && typeof r === 'object') {
    return r.isImage ? 0 : sizeOf(r.stdout, '') + sizeOf(r.stderr, '');
  }
  return sizeOf(r, input.tool_name);
}

if (require.main === module) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { text += d; });
  process.stdin.on('end', () => {
    try {
      const dir = process.env.CLAUDE_PLUGIN_DATA;
      if (!dir || !enabled()) return;
      const input = JSON.parse(text);
      append(dir, { s: input.session_id, k: 'tool', n: input.tool_name, c: outputSize(input) });
    } catch { /* never affect the tool call */ }
  });
}

module.exports = { outputSize };

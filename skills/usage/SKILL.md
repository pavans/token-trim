---
description: Show which tools produced the most output, and how much token-trim saved
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.js" *)
---

Show the user this report exactly as written. Add nothing and run no tools.

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/report.js" "${CLAUDE_PLUGIN_DATA}" "${CLAUDE_SESSION_ID}"`

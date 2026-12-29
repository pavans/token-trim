# Security

Please report security problems privately: on GitHub, open the **Security** tab and choose **Report a vulnerability**. Don't open a public issue.

Only the latest version gets fixes.

## What the plugin can access

- It sees every Bash command before it runs, and rewrites only the ones listed in the README. It always asks and never approves a command.
- Its logging hook receives each tool's output but stores only the size, tool name, time and session id, on your machine.
- It reads `package.json` to detect watch mode.
- It makes no network calls and has no dependencies.

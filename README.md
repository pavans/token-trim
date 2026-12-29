# token-trim

[![CI](https://github.com/pavans/token-trim/actions/workflows/ci.yml/badge.svg)](https://github.com/pavans/token-trim/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Claude Code plugin that shortens noisy build, test and lint output before Claude reads it. It keeps errors, file locations and the final summary, and it keeps the command's exit status. It also reports which tools produce the most output.

## Install

You need [Node.js](https://nodejs.org) 18 or later on your `PATH`, whatever language you work in. There are no other dependencies.

Inside Claude Code, run:

```text
/plugin marketplace add pavans/token-trim
```

```text
/plugin install token-trim@token-trim-marketplace
```

## What it does

When Claude runs a command such as `npm test`, a hook rewrites it to:

```bash
(set -o pipefail; npm test 2>&1 | node '.../hooks/filter.js')
```

Claude then sees something like this instead of 304 lines:

```text
line 0
[... 147 lines hidden ...]
line 149
Error: something broke
line 151
[... 131 lines hidden ...]
line 299
[token-trim: showing 26 of 304 lines. For full output, start the command with TOKEN_TRIM=0]
```

The filter keeps:

- the first 5 and last 15 lines, or the last 40 if it recognizes no error
- each error or `file:line:` location, with 1 line before and 3 after
- whole Python tracebacks, and source excerpts under compiler errors
- the first 30 warnings, and the first 10 of your own frames in each stack trace

Output under 100 lines is never changed. If the filter fails, you get the original output.

**It can hide something useful.** A failure with no error word or file location, away from the end of the output, may be cut. The hidden-line notes show where, and `TOKEN_TRIM=0 npm test` prints everything.

## Confirmation prompts

The hook answers `ask` for each command it rewrites and never approves anything itself. This means:

- You confirm each trimmed command, **even if you already have an allow rule for it**.
- In non-interactive runs (`claude -p`), where nobody can answer, trimmed commands are refused. Set `TOKEN_TRIM=0` there.

## Supported commands

JavaScript/TypeScript, Python, Go, Rust, Java/Kotlin, .NET, C/C++, Ruby, PHP, Swift, Dart/Flutter, Elixir and Scala. The patterns are in `hooks/trim.js`.

These are left unchanged: pipes, chains (`&&`, `||`, `;`), redirects to files, multi-line commands, subshells, trailing comments, watch mode, background commands and JSON output. So `cd app && mvn test` is not trimmed.

For npm, yarn, pnpm and bun scripts, the hook reads `package.json` to see what the script runs. If it starts a watcher, such as `ng test` or `jest --watch`, the command is left unchanged. The same goes for scripts in another package (`-w`, `--prefix`, `--filter`), and for `nx test` in Karma projects. Add `--watch=false` to have those tests trimmed. A watcher hidden elsewhere, such as in a Makefile, is not detected.

### SQL Server

`sqlcmd` is trimmed only when it runs script files, such as `sqlcmd -b -i migrate.sql`. Errors (`Msg ..., Level ...`) and all `SELECT` rows are kept; row counts and progress messages are hidden. These are left unchanged:

- typed queries (`-Q` or `-q`)
- scripts run without column headers (`-h -1`)
- queries through a database connector (MCP), because the plugin only handles Bash commands

This covers script files that create or change stored procedures, functions, views, triggers and tables, and scripts that run procedures with `EXEC`. Ordinary `PRINT` messages can be hidden, so use `RAISERROR` or `THROW` for anything that must be seen.

Use `-b`, or `sqlcmd` reports success even when a statement fails. This has been tested with sample output, not a live SQL Server.

## Settings

Set these environment variables before starting Claude Code:

| Variable | Effect |
|---|---|
| `TOKEN_TRIM_EXTRA="just ci,./build.sh"` | Also trim commands starting with these prefixes |
| `TOKEN_TRIM=0` | Turn trimming off. Also works in front of one command |
| `TOKEN_TRIM_USAGE=0` | Turn the usage log off |

## Usage report

```text
/token-trim:usage
```

This shows output by tool, and characters before and after trimming, for this session and the last 30 days. Token figures are estimates (characters / 4), and tool sizes are approximate.

The log stays on your machine, in `~/.claude/plugins/data/`, and nothing is sent anywhere. It stores the time, session id, tool name and sizes. It never stores commands, file paths or output. Entries are deleted after 30 days.

## Tests

```bash
npm test
```

Use `npm run test:unit` for the quick checks only. There is nothing to install first.

Each language test builds a small project with one deliberate failure in the middle of long output, then compares raw and trimmed runs. Characters are for these small projects only. **Your savings will differ.**

| Test | Characters before | After | Saved |
|---|---:|---:|---:|
| JavaScript (node --test) | 4188 | 969 | 77% |
| TypeScript (tsc) | 6925 | 1845 | 73% |
| Go (go test -v) | 7648 | 759 | 90% |
| Rust (cargo test) | 3641 | 843 | 77% |
| Java (gradle build) | 5834 | 2168 | 63% |
| Java (mvn test) | 7944 | 3116 | 61% |
| C (make) | 3752 | 1014 | 73% |
| C++ (cmake --build) | 8758 | 1737 | 80% |
| Ruby (rake test) | 3932 | 606 | 85% |
| PHP (composer test) | 1837 | 540 | 71% |

Python has only been checked against sample text. Kotlin, .NET, Swift, Dart, Elixir and Scala commands are recognized, but have not been run. The language projects have only been run on Linux. The unit tests also pass on Windows, and CI runs them on macOS too (see the badge above for the latest result). On Windows, the plugin needs Claude Code's Bash tool (Git Bash).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT

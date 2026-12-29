# Contributing

Bug reports and pull requests are welcome. For a large change, please open an issue first.

## Set up

You need Node.js 18 or later and Bash (Git Bash on Windows). There is nothing to install.

```bash
npm run test:unit
```

```bash
npm test
```

`npm test` also builds small failing projects with whichever language tools you have. The Maven test downloads packages.

To try your copy in Claude Code, run this from the folder above it:

```bash
claude --plugin-dir ./token-trim
```

## Rules

- **Never hide a failure.** When unsure, keep the output or leave the command unchanged.
- Keep the command's exit status.
- Never return `permissionDecision: "allow"`.
- Never log commands, paths or output, and make no network calls.
- Use Node.js only, with no dependencies.

## Common changes

- **Add a command:** add a pattern to `COMMANDS` in `hooks/trim.js`, and an example to the `yes` list in `tests/run.js`.
- **A failure was hidden:** add the output as a `kept(...)` test, then change `hooks/filter.js`. Remove any secrets first.

## Release

1. Set the same version in `.claude-plugin/plugin.json` and `package.json`.
2. Add it to the top of `CHANGELOG.md`. The tests check that all three agree.
3. Merge once CI passes, then tag the commit, for example `v0.2.0`.

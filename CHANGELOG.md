# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [0.3.0] - 2026-12-29

### Added
- `sqlcmd` script files are trimmed. SQL Server errors and all `SELECT` rows are kept, and typed queries are left unchanged.

## [0.2.0] - 2026-12-29

### Added
- Automated tests on Linux, macOS and Windows.
- Contribution and security guides, issue templates and an icon.

### Changed
- When no error line is recognized, the filter shows the last 40 lines instead of 15 and says so.

## [0.1.1] - 2026-12-29

### Fixed
- `npm test` and similar scripts are left unchanged when `package.json` starts a watcher, such as `ng test`. Before, output was held until the command timed out.

## [0.1.0] - 2026-12-29

First release.

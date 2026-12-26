# Changelog

[한국어](./CHANGELOG.ko.md)

This file records notable changes to vault-mem. It follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-27

### Changed

- Published package names use the `@blueheart0` scope. Dependencies bundled into the CLI are declared as development dependencies. ([`cf038c3`](https://github.com/blueheart0/vault-mem/commit/cf038c3))
- The npm publish job runs in the GitHub Actions `npm` environment. The npm packages, Rust crate, MCP servers, and Monitor App report version `0.1.1`. ([`2f2413f`](https://github.com/blueheart0/vault-mem/commit/2f2413f))

### Fixed

- Scheduler installation resolves symlinks to the Node.js executable and CLI script before registering the job. The Antigravity Monitor manifest uses `PLUGIN_ROOT` to locate its bundled server. ([`d0fccdb`](https://github.com/blueheart0/vault-mem/commit/d0fccdb))

## [0.1.0] - 2026-12-26

### Added

- Initial public release of the TypeScript CLI and stdio MCP server, Markdown vault, SQLite FTS5 and optional vector search, and ingestion and scheduling pipelines. ([`d900d05`](https://github.com/blueheart0/vault-mem/commit/d900d05))
- Monitor dashboard for MCP Apps and local web use, plus a native Rust companion for search over the shared SQLite index. ([`d900d05`](https://github.com/blueheart0/vault-mem/commit/d900d05))
- Release automation for npm and crates.io packages and native archives for macOS Apple Silicon, Linux x86_64, and Windows x86_64. ([`fcf30f2`](https://github.com/blueheart0/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/blueheart0/vault-mem/commit/ce37180), [`9dbb299`](https://github.com/blueheart0/vault-mem/commit/9dbb299))

### Security

- Added vault path and SQLite symlink checks, expanded secret redaction, and hardened Monitor host and origin checks. ([`fcf30f2`](https://github.com/blueheart0/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/blueheart0/vault-mem/commit/ce37180))
- Added optional Monitor API token authentication, restricted automatic Git commits to selected vault paths, and protected existing notes against pipeline filename collisions. ([`9034d84`](https://github.com/blueheart0/vault-mem/commit/9034d84))

[Unreleased]: https://github.com/blueheart0/vault-mem/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/blueheart0/vault-mem/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/blueheart0/vault-mem/releases/tag/v0.1.0

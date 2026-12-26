# Contributing to vault-mem

Use GitHub issues for bug reports and feature requests. For vulnerabilities, follow the private reporting process in [SECURITY.md](./SECURITY.md).

## Development setup

Use Node.js 22.13.0 or later and pnpm 10. Rust stable is optional for TypeScript-only changes. Run the commands below from the repository root.

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

For changes to the native companion or the shared search format, run the Rust checks too.

```sh
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
```

CI runs the TypeScript build, type check, and tests, along with the Rust tests, on Linux, macOS, and Windows.

## Repository layout

| Directory | Purpose |
| --- | --- |
| [`packages/cli`](./packages/cli) | CLI commands, vault MCP tools, and agent setup |
| [`packages/core`](./packages/core) | SQLite indexing and search, configuration, providers, ingestion, and pipelines |
| [`packages/monitor`](./packages/monitor) | Local web server, Monitor MCP server, and shared dashboard |
| [`crates/vault-mem-cli`](./crates/vault-mem-cli) | Native `vault-mem-mcp` binary |
| [`docs`](./docs) | User guides and reference material |
| [`.github/workflows`](./.github/workflows) | CI and tagged release automation |

## Pull requests

- Keep changes focused. In the PR, explain the user-facing impact, link the related issue if there is one, and list the checks you ran.
- Add regression coverage for behavior changes. When editing shared SQLite data or search behavior, check TypeScript indexing and native search against the same vault.
- Verify commands, options, environment variables, and MCP tool names against their implementations. Use synthetic paths, sample data, and placeholder credentials in examples and fixtures.
- Update English and Korean docs together when changing documented behavior. Keep examples, options, and section structure aligned, and update both `Unreleased` changelog sections for notable user-facing changes.

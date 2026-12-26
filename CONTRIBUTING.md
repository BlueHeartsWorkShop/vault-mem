# Contributing

Thank you for contributing to `vault-mem`!

## Development Setup

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
```

## Guidelines

- Keep defaults neutral: never commit personal paths, tokens, or usernames.
- Add unit or mock E2E tests for new behavior.
- Ensure `pnpm build`, `pnpm typecheck`, `pnpm test`, and `cargo test` pass before opening a PR.

# vault-mem

Local-first LLM wiki & hybrid memory library (Obsidian-compatible Markdown vault + SQLite FTS5 & vector search + MCP server + unified Monitor dashboard).

[한국어 문서](README.ko.md)

## Features

- **Zero-config keyword search**: Works out of the box with SQLite FTS5 (`WAL` + versioned migrations). Add any OpenAI-compatible or Ollama embedding endpoint for hybrid RRF search.
- **Multilingual tokenizer**: Auto-detects Latin, Korean (particle stemming + syllable bigrams), and CJK scripts.
- **Pluggable providers & ingestors**: OpenAI-compatible APIs (with Bearer auth), Ollama, Claude Code `.jsonl`, Antigravity transcripts, and arbitrary Markdown directories.
- **Cross-platform scheduler**: Adapters for macOS (`launchd`), Linux (`systemd --user`), and Windows (`schtasks`).
- **Unified Vault Monitor (`@blueheart0/vault-mem-monitor`)**: Single source builds both MCP App (`dashboard.html` + Claude/Antigravity manifests) and a loopback-only local web dashboard (`127.0.0.1`).
- **Native Rust CLI/MCP (`crates/vault-mem-cli`)**: Fast companion binary reading the exact same `.vault-mem/search.db`.
- **Secret redaction**: Built-in scrubbing for API keys, GitHub/AWS/Google/Slack tokens, JWTs, PEM keys, Bearer headers, and `.vaultmemignore`.

## Quickstart (3 minutes)

```bash
pnpm install
pnpm build
node packages/cli/dist/cli.mjs init --vault ~/vault-mem --locale en
node packages/cli/dist/cli.mjs index
node packages/cli/dist/cli.mjs search "architecture decision"
node packages/cli/dist/cli.mjs monitor --port 4173
```

## Architecture

```
packages/core     → @blueheart0/vault-mem-core (TypeScript SDK, DB, search, providers, ingestors, scheduler, pipeline)
packages/cli      → @blueheart0/vault-mem (CLI, stdio MCP server, setup wizard)
packages/monitor  → @blueheart0/vault-mem-monitor (MCP App + loopback web UI + Claude/Antigravity plugin bundles)
crates/vault-mem-cli → Rust native fast CLI & MCP server (vault-mem-mcp)
```

## Configuration

See [docs/configuration.md](docs/configuration.md) for XDG config paths, environment variable overrides, and provider schemas.

## License

MIT

# vault-mem

[![npm](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem?logo=npm)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![CI](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/ci.yml)
[![Release](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/release.yml/badge.svg)](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/release.yml)
[![Docs](https://img.shields.io/badge/docs-GitHub%20Pages-0284c7?logo=githubpages)](https://blueheartsworkshop.github.io/vault-mem/)
[![Glama MCP](https://glama.ai/mcp/servers/BlueHeartsWorkShop/vault-mem/badges/score.svg)](https://glama.ai/mcp/servers/BlueHeartsWorkShop/vault-mem)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/LICENSE)

[한국어](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/README.ko.md) · [Docs](https://blueheartsworkshop.github.io/vault-mem/) · [Getting Started](#getting-started) · [CLI & MCP](#cli--mcp) · [Configuration](#configuration) · [Architecture](#architecture) · [Changelog](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.md)

vault-mem makes project knowledge searchable by people and AI assistants. Keep decisions, fixes, and runbooks in an Obsidian-compatible Markdown vault, then retrieve them from the terminal or a Model Context Protocol (MCP) client. SQLite keyword search runs locally, and you can add embeddings for hybrid search.

## Getting Started

### One-line install

With Node.js 22.13.0 or later, either command creates the vault, connects detected agents (Claude, Antigravity, Cursor), and schedules background jobs:

```sh
npx @blueheartsworkshop/vault-mem install
# or
curl -fsSL https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/install.sh | sh
```

Preview the changes first with `npx @blueheartsworkshop/vault-mem install --dry-run`.

A first install auto-detects models served by a local oMLX or Ollama server; without a model, FTS5 keyword search still works immediately. If Ollama is installed, run `npx @blueheartsworkshop/vault-mem install --pull-ollama` to pull the recommended lightweight LLM and embedding models (`qwen2.5:7b`, `nomic-embed-text`) and wire them up.

### One-line uninstall

```sh
vault-mem uninstall --remove-global
# or
curl -fsSL https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/uninstall.sh | sh
```

This removes the scheduled job, the `vault-mem` MCP entries, and the config file. Your vault and its Markdown files are kept unless you pass `--remove-vault`.

### Install with npm

Use Node.js 22.13.0 or later. The npm CLI includes a stdio MCP server and the local web Monitor.

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem init --locale en
```

Create a file named `wiki/getting-started.md` inside your vault (by default, `~/vault-mem`). Give it a heading and a sentence such as “Project decisions live in this vault.” Then index the vault and search for the note.

```sh
vault-mem index
vault-mem search "project decisions"
```

### Use the native companion

Download the archive for your platform from [GitHub Releases](https://github.com/BlueHeartsWorkShop/vault-mem/releases), extract it, and put the executable on your `PATH`. The prebuilt binary runs without a Rust toolchain.

| Platform | Release archive |
| --- | --- |
| macOS (Apple Silicon) | `vault-mem-mcp-aarch64-apple-darwin.tar.gz` |
| Linux (x86_64) | `vault-mem-mcp-x86_64-unknown-linux-gnu.tar.gz` |
| Windows (x86_64) | `vault-mem-mcp-x86_64-pc-windows-msvc.zip` |

With stable Rust, build from a checkout with `cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml`. The executable is `vault-mem-mcp` (or `vault-mem-mcp.exe` on Windows) in `crates/vault-mem-cli/target/release/`. Once the crate is published to crates.io, you can install it with `cargo install vault-mem-cli --locked`.

The native companion searches the same `.vault-mem/search.db` that `vault-mem index` builds. After indexing, try `vault-mem-mcp search "project decisions"`.

## CLI & MCP

- **Terminal.** Run `vault-mem help` for commands or `vault-mem monitor --port 4173` and open [the local dashboard](http://127.0.0.1:4173).
- **npm MCP server (unified).** Set your client's command to `vault-mem` with the argument `mcp`. Since v0.8.0 it serves both knowledge tools (`vault_search`, `vault_index`, `vault_note`, `vault_timeline`) and Monitor MCP App tools (`open_vault_monitor`, `vault_status_snapshot`, plus `ui://vault-mem/dashboard.html`) from one process. Manage bundled agent plugins with `vault-mem plugin <list|path|install|uninstall>`.
- **Native MCP server.** Set your client's command to `vault-mem-mcp` with the argument `mcp` to expose `vault_search`, `vault_index`, and `vault_note` over stdio.
- **Native CLI.** `vault-mem-mcp` also provides `search`, `toc`, `note`, and `context`. Indexing and the knowledge pipeline still use the npm CLI.

## What's new in v0.10.0

- **Scoped search.** Filter by `--project`, `--category`, `--tag`, or `--since YYYY-MM-DD`. Search can boost matches from the current project via `search.projectBoost`.
- **Wikilink graph.** SQLite indexes outgoing links and backlinks. Inspect both with `vault-mem page <wiki/path.md> --links`. Agent-mode compile can follow backlinks with `get_backlinks`.
- **Temporal validity.** Track `valid_until`, `review_after`, and `verified_at` in frontmatter. `vault-mem lint` queues stale pages for review. Enable `search.recencyDecay` to favor recent knowledge.
- **Progressive disclosure.** Use `search --compact` in the Node and Rust CLIs or `compact: true` with `vault_search` on either MCP server. View a page's history with `vault-mem timeline <wiki/path.md>` or the Node MCP tool `vault_timeline`.
- **Core ↔ Archival bridge.** `vault-mem offload <file>` previews a diff for moving sections from `MEMORY.md` or `CLAUDE.md` into the vault. `--apply` saves a `0600` backup and writes the changes. Use `--restore <backup-file> --apply` to restore the source file.
- **Knowledge gaps and reranking.** See missed or low-confidence queries in `vault-mem gaps` and the Knowledge Gaps card in Monitor Overview. Opt in via `search.rerank.enabled` with the `llm` or `http` provider.

## Key Features

- **Multilingual search.** Index Markdown with SQLite FTS5 and tokenization for Latin text, Korean, and CJK scripts. Optional OpenAI-compatible or Ollama embeddings add vector search with reciprocal rank fusion.
- **Knowledge pipeline.** Collect Claude Code and Antigravity session data or configured Markdown directories. Use a configured LLM to turn source notes into wiki pages. Optional zero-dependency Bounded Tool-Loop compilation via `vault-mem compile --agent` uses `search_wiki` and `read_page`; configure `pipeline.compileMode: agent` and `compileMaxSteps: 1..6`. Schedule jobs with launchd on macOS, systemd user timers on Linux, or Task Scheduler on Windows.
- **Vault visibility.** Inspect vault health, processing backlog, search results, pending supersede warnings (`pendingSupersede`), and recent events in the React 19 + Astryx **Vault Mem Console** (loopback web Monitor or MCP App host).
- **Data safeguards.** Redact common credential patterns in generated notes, exclude files from indexing with `.vaultmemignore`, and keep the web Monitor on loopback. See the [security policy](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/SECURITY.md).

## Configuration

The CLI resolves the config path from `--config` and then `VAULT_MEM_CONFIG`. Otherwise, it searches `$XDG_CONFIG_HOME/vault-mem` (default `~/.config/vault-mem`) in order of `config.yaml`, `config.yml`, then legacy `config.json`. New declarative configs are saved as `config.yaml`. Select a vault with `--vault` or `VAULT_MEM_VAULT` and use its `vault-mem.yaml` to override allowlisted settings. The Rust companion supports the same file precedence and per-vault overrides, with environment variables for path selection. The Node CLI provides `vault-mem config show`, `path`, `migrate`, `init-vault`, and `schema`. See the [configuration reference](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md).

Use `llm.fallbacks[]` to try OpenAI-compatible and Ollama endpoints in priority order across devices.

## Architecture

Markdown is the source of truth. The TypeScript core builds the SQLite search index, and the TypeScript CLI, Monitor, and native companion use it to search the vault.

| Package | Source | Role |
| --- | --- | --- |
| [`@blueheartsworkshop/vault-mem`](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem) | [`packages/cli`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli) | CLI, stdio MCP server, and agent setup |
| `@blueheartsworkshop/vault-mem-core` *(internal; bundled in `@blueheartsworkshop/vault-mem/core` since v0.8.0)* | [`packages/core`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core) | TypeScript SDK for search, ingestion, and pipelines |
| `@blueheartsworkshop/vault-mem-monitor` *(internal; bundled in `@blueheartsworkshop/vault-mem` since v0.8.0)* | [`packages/monitor`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor) | Unified MCP App and local web dashboard |
| `vault-mem-cli` | [`crates/vault-mem-cli`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/crates/vault-mem-cli) | Native Rust `vault-mem-mcp`: CLI (`search`, `toc`, `note`, `context`) and stdio MCP server (`vault_search`, `vault_index`, `vault_note`) |

## Documentation

- [Getting Started](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.md)
- [CLI & MCP](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.md)
- [Configuration](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md)
- [Architecture](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.md)
- [Monitor & Plugins](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/monitor.md)
- [Comparison](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/comparison.md)
- [Troubleshooting](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/troubleshooting.md)
- [Releasing](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/releasing.md)

See the [Changelog](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.md), [Contributing guide](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CONTRIBUTING.md), and [Security policy](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/SECURITY.md) for release history, development guidelines, and vulnerability reporting.

## Development

From the repository root, use Node.js 22.13.0 or later and pnpm 10 for the TypeScript workspace. Use stable Rust for the native companion.

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

```sh
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
```

## Engineering Note

Read the full architecture deep dive and design trade-offs on the engineering blog:

- [Local-First LLM Wiki & Hybrid FTS5/Vector Memory with Superseded Ranking](https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html)

## License

[MIT](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/LICENSE)

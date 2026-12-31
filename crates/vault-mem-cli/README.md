# vault-mem-mcp

[![Crates.io](https://img.shields.io/crates/v/vault-mem-cli)](https://crates.io/crates/vault-mem-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Native Rust implementation of the `vault-mem-mcp` command. Since v0.7.0 it shares the core capabilities of the Node package (search, table of contents, and note capture) from the command line or over a JSON-RPC stdio MCP server, and prints a compact context snippet. Search runs FTS5 with optional Ollama/OpenAI-compatible embeddings against the index that the Node CLI builds (`vault-mem index`). Indexing and the knowledge pipeline are not part of this binary.

## Install

```sh
cargo install vault-mem-cli
```

The package installs a single binary named `vault-mem-mcp`.

## Usage

```sh
vault-mem-mcp search "SQLite" --k 5
vault-mem-mcp search "검색" --exclude-superseded --json
vault-mem-mcp toc --filter sqlite
vault-mem-mcp note "Use WAL mode" --project demo --content "Decision and reason"
vault-mem-mcp context
vault-mem-mcp mcp
```

| Command | What it does |
| :--- | :--- |
| `search <query>` | Search the index. Options: `--k N`, `--exclude-superseded`, `--json`. |
| `toc` | Print `index.md` and recent context. Options: `--filter <keyword>`, `--json`. |
| `note "<title>"` | Save a note to `raw/remote/` with secrets redacted. Body from `--content`, `--file`, or stdin. Options: `--project` (default `general`), `--json`. |
| `context` | Print the context snippet as SessionStart hook JSON. |
| `mcp` | Run the stdio MCP server. This is the default with no command. |

## MCP tools

The server implements `initialize`, `ping`, `tools/list`, and `tools/call`.

| Tool | Arguments |
| :--- | :--- |
| `vault_search` | `query` (required), `k` (1–15, default 5), `includeSuperseded` (default `true`) |
| `vault_index` | `filter` (optional keyword) |
| `vault_note` | `title` and `content` (required), `project` (default `general`) |

## Configuration

The config file is `VAULT_MEM_CONFIG` if set. Otherwise the binary looks in `$XDG_CONFIG_HOME/vault-mem` (default `~/.config/vault-mem`) for `config.yaml` → `config.yml` → `config.json`. `VAULT_MEM_VAULT` overrides the vault path, and a per-vault `vault-mem.yaml` can override allowlisted settings. Configuration and vault data must be readable by the local process.

[Getting started](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.md) · [CLI and MCP reference](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.md) · [Configuration](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md)

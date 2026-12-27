# vault-mem-mcp

[![Crates.io](https://img.shields.io/crates/v/vault-mem-cli)](https://crates.io/crates/vault-mem-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Native Rust implementation of the `vault-mem-mcp` command. It opens an existing SQLite-backed vault, performs FTS5 and optional Ollama/OpenAI-compatible embedding search, exposes a JSON-RPC stdio MCP server, and prints a compact context snippet.

## Install

```sh
cargo install vault-mem-cli
```

The package installs a single binary named `vault-mem-mcp`.

## Usage

```sh
vault-mem-mcp search "SQLite" --k 5
vault-mem-mcp search "검색" --k 5 --json
vault-mem-mcp context
vault-mem-mcp mcp
```

Running the binary with no command is equivalent to `vault-mem-mcp mcp`. The MCP server implements `initialize`, `ping`, `tools/list`, and `tools/call`, and currently exposes the `vault_search` tool. Its arguments are `query` (required) and `k` (1–15, default 5).

Configuration is read from `VAULT_MEM_CONFIG`, `XDG_CONFIG_HOME/vault-mem/config.json`, or the platform home-directory configuration location. The vault path may also be overridden with `VAULT_MEM_VAULT`. Configuration and vault data must be readable by the local process.

[Getting started](../../docs/getting-started.md) · [CLI and MCP reference](../../docs/cli-and-mcp.md) · [Configuration](../../docs/configuration.md)

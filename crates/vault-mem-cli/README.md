# vault-mem-mcp

[![GitHub release](https://img.shields.io/github/v/release/BlueHeartsWorkShop/vault-mem)](https://github.com/BlueHeartsWorkShop/vault-mem/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

A native Rust search CLI and stdio MCP server for [vault-mem](https://github.com/BlueHeartsWorkShop/vault-mem). It searches the `<vault>/.vault-mem/search.db` index that the Node.js tooling builds.

It does not create vaults or build the index. Run [`vault-mem index`](../../packages/cli/README.md) first.

## Install

### Prebuilt binaries

No Rust toolchain is needed. Download the archive for your platform from [GitHub Releases](https://github.com/BlueHeartsWorkShop/vault-mem/releases), extract it and put the binary on your `PATH`.

| Platform | Archive |
| --- | --- |
| macOS (Apple Silicon) | `vault-mem-mcp-aarch64-apple-darwin.tar.gz` |
| Linux x86_64 | `vault-mem-mcp-x86_64-unknown-linux-gnu.tar.gz` |
| Windows x86_64 | `vault-mem-mcp-x86_64-pc-windows-msvc.zip` |

### Build from source

The crate is not published on crates.io yet, so build from a checkout:

```sh
git clone https://github.com/BlueHeartsWorkShop/vault-mem.git
cd vault-mem
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
```

The binary is `crates/vault-mem-cli/target/release/vault-mem-mcp` (`.exe` on Windows).

## Search

```sh
vault-mem-mcp search "SQLite" --k 5
vault-mem-mcp search "SQLite" --json
```

| Command | Purpose |
| --- | --- |
| `vault-mem-mcp` or `vault-mem-mcp mcp` | Run the stdio MCP server. |
| `vault-mem-mcp search <query> [--k N] [--json]` | Search the index. |
| `vault-mem-mcp context` | Print the start of `index.md` and `recent-mem.md` as SessionStart hook JSON. |

## Configuration

The binary reads the same config file as the Node.js CLI: `VAULT_MEM_CONFIG`, else `$XDG_CONFIG_HOME/vault-mem/config.json`, else `~/.config/vault-mem/config.json`. There is no `--config` or `--vault` flag. `VAULT_MEM_VAULT` overrides the vault path, which defaults to `~/vault-mem`.

Search uses FTS5 keywords. When embeddings are enabled and the index holds vectors, it combines them with vector similarity.

## MCP client

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "/path/to/vault-mem-mcp",
      "args": [],
      "env": { "VAULT_MEM_VAULT": "/path/to/vault-mem" }
    }
  }
}
```

The server exposes one tool, `vault_search`, with `query` (required) and `k` (1–15, default 5). For `vault_index` and `vault_note`, use `vault-mem mcp` from the [Node.js CLI](../../packages/cli/README.md).

[Getting started](../../docs/getting-started.md) · [CLI & MCP reference](../../docs/cli-and-mcp.md) · [Configuration](../../docs/configuration.md)

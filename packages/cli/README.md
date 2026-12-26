# @blueheartsworkshop/vault-mem

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[한국어](./README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli)

The `vault-mem` CLI creates and indexes local Markdown vaults, searches them with SQLite FTS5 and optional vector search, and serves memory tools over stdio MCP.

## Install and search

Requires Node.js 22.13.0 or newer. Run this example from an empty directory. Its separate config file keeps the demo vault and indexing settings together.

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem help

printf '%s\n' '{"ingestors":{"claudeCode":false,"antigravity":false}}' > demo-config.json
vault-mem init --config ./demo-config.json --vault ./demo-vault --no-git
printf '# First note\n\nThe search index uses SQLite FTS5.\n' > demo-vault/wiki/howto/first-note.md
vault-mem index --config ./demo-config.json
vault-mem search "SQLite" --config ./demo-config.json --k 5
```

`index` and `sync` run the same pipeline. By default it reads supported local AI session transcripts to write redacted snippets to `recent-mem.md`. The example disables both ingestors. Run `index` again after changing pages in `wiki/`.

## Connect an MCP client

Set the client command to `vault-mem` with `mcp` as its argument. For the demo vault, add `--config` followed by the absolute path to `demo-config.json` to the client's argument list.

| Tool | Purpose |
| --- | --- |
| `vault_search` | Search indexed pages by query. |
| `vault_index` | Read the vault overview and recent memory. |
| `vault_note` | Save a redacted note under `raw/remote/`. |

For the default configuration, preview registration with `vault-mem setup claude --dry-run`, then run it without `--dry-run` to register. The setup command also accepts `antigravity` and `cursor`.

Run `vault-mem monitor --port 4173` for the local web dashboard at `http://127.0.0.1:4173`. To view the demo vault, add `--config ./demo-config.json`.

[Getting started](../../docs/getting-started.md) · [CLI & MCP reference](../../docs/cli-and-mcp.md) · [Configuration](../../docs/configuration.md)

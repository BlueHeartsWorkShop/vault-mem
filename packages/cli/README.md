# @blueheartsworkshop/vault-mem

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[한국어](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/cli/README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli)

The `vault-mem` package is the all-in-one distribution for vault-mem: it includes the CLI, the unified MCP stdio server (knowledge tools + interactive dashboard UI), the core library (`@blueheartsworkshop/vault-mem/core`), the local web monitor, and self-contained agent plugin bundles (`antigravity`, `claude`, `codex`, `orca`) with a portable `vault-mem` skill.

## Install

Requires Node.js 22.13.0 or newer.

```sh
npm install --global @blueheartsworkshop/vault-mem
vault-mem help
```

## Create, index, and search

```sh
vault-mem init ./demo-vault --locale en --no-git
mkdir -p demo-vault/wiki/howto
printf '# First note\n\nThe search index uses SQLite FTS5.\n' > demo-vault/wiki/howto/first-note.md
VAULT_MEM_VAULT="$PWD/demo-vault" vault-mem index
VAULT_MEM_VAULT="$PWD/demo-vault" vault-mem search "SQLite" --k 5
```

`index` runs the sync pipeline and rebuilds the SQLite index. `sync` is an alias for the same pipeline. Add `--json` to `search` for structured output (active hits with queued supersede proposals include `pendingSupersede` notices).

## What's new in v0.10.0

- **Scoped search.** Filter by `--project`, `--category`, `--tag`, or `--since YYYY-MM-DD`. Search can boost matches from the current project via `search.projectBoost`.
- **Wikilink graph.** SQLite indexes outgoing links and backlinks. Inspect both with `vault-mem page <wiki/path.md> --links`. Agent-mode compile can follow backlinks with `get_backlinks`.
- **Temporal validity.** Track `valid_until`, `review_after`, and `verified_at` in frontmatter. `vault-mem lint` queues stale pages for review. Enable `search.recencyDecay` to favor recent knowledge.
- **Progressive disclosure.** Use `search --compact` in the Node and Rust CLIs or `compact: true` with `vault_search` on either MCP server. View a page's history with `vault-mem timeline <wiki/path.md>` or the Node MCP tool `vault_timeline`.
- **Core ↔ Archival bridge.** `vault-mem offload <file>` previews a diff for moving sections from `MEMORY.md` or `CLAUDE.md` into the vault. `--apply` saves a `0600` backup and writes the changes. Use `--restore <backup-file> --apply` to restore the source file.
- **Knowledge gaps and reranking.** See missed or low-confidence queries in `vault-mem gaps` and the Knowledge Gaps card in Monitor Overview. Opt in via `search.rerank.enabled` with the `llm` or `http` provider.

## Commands

```text
vault-mem install [<dir> | --vault <dir>] [--locale en|ko] [--no-plugin]
vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem config <path|show|migrate|init-vault|schema>
vault-mem search <query> [--k 5] [--project <name>] [--category <cat>] [--tag <tag>]
                 [--since <YYYY-MM-DD>] [--compact] [--exclude-superseded] [--full] [--json]
vault-mem toc [--filter <keyword>] [--json]
vault-mem note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
vault-mem page <wiki/path.md> [--links | --raw] [--json]
vault-mem timeline <wiki/path.md> [--limit <1..100>] [--json]
vault-mem offload <file> [--apply | --dry-run]
vault-mem offload <file> --restore <backup-file> [--apply | --dry-run]
vault-mem gaps [--limit <1..100>] [--dismiss <query> | --clear] [--json]
vault-mem index | sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]
vault-mem lint [--report]
vault-mem nightly | weekly | tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>] [--json]
vault-mem restore <wiki/path.md> [--json]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor|codex|orca> [--dry-run]
vault-mem plugin <list|path|install|uninstall> [antigravity|claude|codex|orca|auto|all] [--dry-run] [--json]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
```

Use `--config <path>` with commands that load configuration. `init` accepts `--vault <dir>` or a positional directory.

## Configuration

New global configs default to `config.yaml`. The default search order is `config.yaml` → `config.yml` → legacy `config.json`. A `vault-mem.yaml` file at the vault root can override allowlisted settings. Run `vault-mem config migrate` to convert an existing JSON config to YAML.

## MCP

Start the stdio server with:

```sh
vault-mem mcp
```

It exposes both knowledge tools (`vault_search`, `vault_index`, `vault_note`, `vault_timeline`) and the Monitor UI tools (`open_vault_monitor`, `vault_status_snapshot`, and the `ui://vault-mem/dashboard.html` MCP App resource) from a single server process. Preview client registration with `vault-mem setup claude --dry-run`, `vault-mem setup antigravity --dry-run`, or `vault-mem setup cursor --dry-run`; remove `--dry-run` to write the MCP entry.

## Agent plugins

Manage bundled `vault-mem` plugins (unified MCP server + dashboard UI + portable `vault-mem` skill) directly from the CLI:

```sh
vault-mem plugin list
vault-mem plugin path antigravity
vault-mem plugin install antigravity
vault-mem plugin uninstall antigravity
```

For Claude Code, run `claude --plugin-dir "$(vault-mem plugin path claude)"` or install into `~/.claude/plugins/vault-mem`.

## Dashboard

```sh
vault-mem monitor --port 4173
```

Open `http://127.0.0.1:4173` to use the React 19 + Astryx **Vault Mem Console** (with light/dark theming, responsive side-panel layouts, and direct `pendingSupersede` review jump links). The listener is restricted to loopback hosts.

[Getting started](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.md) · [CLI and MCP reference](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.md) · [Configuration](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md)

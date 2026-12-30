---
name: vault-mem
description: Search, inspect, and save durable knowledge notes in the configured vault-mem vault. Prefer the local `vault-mem` CLI when a shell is available, and use the unified MCP tools (including the Vault Mem dashboard UI) in remote or MCP-only environments.
---

# vault-mem

Use `vault-mem` to retrieve past architectural decisions, setup guides, troubleshooting notes, and project context before guessing, and to record durable findings for future sessions.

## When a local shell is available (CLI-first)

Prefer the `vault-mem` CLI for fast, scriptable access:

- **Hybrid search (vector + FTS5)**:
  `vault-mem search "<query>" --k 5` (add `--json` for structured output, `--full` for full excerpts)
- **Read table of contents / recent memory**:
  `vault-mem toc` or `vault-mem toc "<keyword>"`
- **Save a durable note** (secrets are redacted automatically):
  `vault-mem note "<title>" --project "<project>" --content "<markdown>"`
  (or pipe content via stdin)
- **Inspect status & pages**:
  `vault-mem status`
  `vault-mem pages --status active`
  `vault-mem page <wiki/path.md>`
- **Sync / index / maintenance**:
  `vault-mem sync` · `vault-mem index` · `vault-mem lint`
- **Open the local web monitor**:
  `vault-mem monitor` (loopback only at `http://127.0.0.1:4173`)
- **Manage agent plugins**:
  `vault-mem plugin list`
  `vault-mem plugin install <antigravity|claude|codex|orca|auto|all>`

## When using MCP tools (remote, MCP-only, or interactive UI)

The unified `vault-mem` MCP server exposes both knowledge tools and the monitor UI in a single process:

- `vault_search` — hybrid vector + multilingual FTS5 search (`query`, optional `k`, `includeSuperseded`)
- `vault_index` — read `index.md` (with optional `filter`) and `recent-mem.md`
- `vault_note` — save a durable note into `raw/remote/` (`title`, optional `project`, `content`)
- `open_vault_monitor` — open the interactive Vault Mem dashboard in the side panel or full page
- `vault_status_snapshot` — render an inline status card and Markdown summary

## Best practices

1. Always search existing vault notes before assuming how a repository or environment is configured.
2. Follow replacement pointers when a search result is marked `[SUPERSEDED -> ...]`.
3. Never write secrets, API keys, tokens, or credentials into notes.

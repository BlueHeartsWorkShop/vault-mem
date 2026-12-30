---
title: Live Monitor & Plugins
description: Local status dashboard running as MCP App and loopback Web UI with full HTTP API, search, review queue, and page management.
---

# Live Monitor & IDE Plugins

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[한국어](./monitor.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/docs)

## Vault Mem Console

Since v0.8.0, **Vault Mem Console** is bundled directly inside **`@blueheartsworkshop/vault-mem`** (alongside the CLI, unified MCP server, and portable agent plugins). As of v0.9.0 it is built with React 19 and Meta Astryx (build-time only — zero new runtime dependencies) and runs identically as an MCP App (`ui://vault-mem/dashboard.html`) inside AI IDEs and as a loopback Web UI at `127.0.0.1:4173`, with light/dark host theming, responsive side-panel layouts, and a built-in EN/KO language toggle.

## Delivery Modes

- **AI Clients → stdio MCP App → vault-mem**: Unified `vault-mem` plugins register both knowledge tools and Monitor UI tools (`open_vault_monitor` / `vault_status_snapshot` / `app_get_status` / `app_run_action` / `app_search`) in one process.
- **Browser → 127.0.0.1:4173 HTTP API → vault-mem monitor → Markdown Vault, SQLite search.db, LLM/Embed Chain**: loopback Web UI with full HTTP API surface.
- The MCP App side panel and loopback Web UI are thin UI shells. They delegate vault reads, writes, and actions to the `vault-mem` CLI `--json` subprocess. Set `VAULT_MEM_BIN` to choose the executable (it must point to the Node `vault-mem` CLI, not the Rust `vault-mem-mcp` binary); `VAULT_MEM_MONITOR_TRANSPORT=in-process` enables the in-process fallback.

```mermaid
flowchart LR
    AI["AI Clients (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|stdio MCP| MA["vault-mem (unified MCP + App)"]
    BR["Browser"] <-->|HTTP API 127.0.0.1:4173| MA
    MA --> CLI["vault-mem CLI (--json)"]
    CLI <--> Vault["Markdown Vault"]
    CLI <--> DB[("SQLite search.db")]
    CLI <--> LLM["LLM / Embed Chain"]
    CLI <--> Events[("events.jsonl")]
```

## Interactive Walkthrough

### 1. Overview & Quick Actions
View vault health, sync status, and trigger quick actions.
![Vault Mem Console Overview](/images/monitor-overview.png)

### 2. Review Queue
Inspect and manage review candidates and supersede recommendations.
![Vault Mem Console Review Queue](/images/monitor-reviews.png)

### 3. Vault Explorer
Browse and manage vault pages and note status. Pages with queued supersede proposals display a `Pending review` badge in the list and a warning banner with candidate links, confidence, and an `Open review` jump button in the detail pane.
![Vault Mem Console Vault Explorer](/images/monitor-explorer.png)

### 4. Search Inspector
Test and inspect semantic and keyword searches against the vault index. Active hits with queued supersede proposals surface a non-collapsible warning banner (`pendingSupersede`) with candidate links, confidence, and an `Open review` button, alongside `REPLACES` badges and `replacedBy` links. Approving or dismissing a review immediately updates the search warnings.
![Vault Mem Console Search Inspector](/images/monitor-search.png)

### 5. Activity & Action Output
Structured pipeline events from `events.jsonl`, job lock state, live action console output with copy button.


## Setup Guides

**Loopback Web UI**

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

Open `http://127.0.0.1:4173`. The web server accepts loopback hosts only and validates `Host` and `Origin` headers.

**IDE / MCP App Plugins**

> Note: `vault-mem setup <client>` registers the unified `vault-mem` MCP server. Since v0.8.0, `vault-mem plugin install <target>` installs the self-contained plugin bundle (MCP + Vault Mem Console + portable `vault-mem` skill) from `packages/cli/dist/plugins/<target>`.

- **Antigravity**: Run `vault-mem plugin install antigravity` (installs to `~/.gemini/config/plugins/vault-mem`, removes legacy `vault-mem-monitor`, and deduplicates `mcp_config.json`).
- **Claude Code**: Run `claude --plugin-dir "$(vault-mem plugin path claude)"` or `vault-mem plugin install claude`.
- **Claude Desktop**: Add a `vault-mem` entry under `mcpServers` running `vault-mem mcp` (or `node --no-warnings <abs>/packages/cli/dist/mcp-server.mjs`).
- **Codex App**: Run `vault-mem plugin install codex`, or add to `~/.codex/config.toml`:
  ```toml
  [mcp_servers.vault-mem]
  command = "vault-mem"
  args = ["mcp"]
  ```
- **Orca**: Built-in browser panel to `http://127.0.0.1:4173` or merge `orca-mcp.json` from `vault-mem plugin path orca`.

## MCP Tools Table

| Tool | Visibility | Description |
| :--- | :--- | :--- |
| `open_vault_monitor` | Public | Open the dashboard UI and return a Markdown status summary. |
| `vault_status_snapshot` | Public | Return an inline status card and Markdown summary. |
| `app_get_status` | App-only | Get current vault status. |
| `app_run_action` | App-only | Run `sync`, `index`, `lint`, or `nightly`. |
| `app_search` | App-only | Search the vault monitor. |
| `vault_reviews` | App-only | List review queue entries. |
| `vault_review_decide` | App-only | Approve (`a`) or dismiss (`d`) a supersede candidate. |
| `vault_pages` | App-only | List vault pages. |
| `vault_page_status` | App-only | Change the page status (supersede or restore). |

## Loopback HTTP API Table

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/status` | Get current vault status |
| `POST` | `/api/action` | Run sync, index, lint, or nightly |
| `POST` | `/api/search` | Search the vault body `{ query, k, includeSuperseded }` |
| `GET` | `/api/reviews` | List review queue entries |
| `POST` | `/api/reviews/approve` | Approve a supersede candidate |
| `POST` | `/api/reviews/dismiss` | Dismiss a supersede candidate |
| `GET` | `/api/pages` | List vault pages |
| `GET` | `/api/page` | Get page content |
| `POST` | `/api/pages/supersede` | Supersede a page |
| `POST` | `/api/pages/restore` | Restore a page |

**Security**: Loopback-only, Host/Origin DNS rebinding validation, 64 KiB body cap, CSP. Token passed via `Authorization: Bearer` or `X-Vault-Mem-Token` header with constant-time comparison.

## Library API

Public programmatic exports are available from `@blueheartsworkshop/vault-mem/core` (including `getVaultStatus`, `search`, `loadConfig`, and pipeline helpers). Monitor HTTP/MCP server factories are internal to the workspace package `packages/monitor` and are launched via `vault-mem mcp` and `vault-mem monitor`.

```js
import { getVaultStatus, search } from "@blueheartsworkshop/vault-mem/core";

const status = await getVaultStatus();
console.log(status.health);

const results = await search(status.vault, "architecture", { k: 5 });
console.log(results.results.length);
```

Cross‑links: [Getting Started](./getting-started.md), [Architecture](./architecture.md), [Configuration](./configuration.md), [CLI & MCP](./cli-and-mcp.md), [Troubleshooting](./troubleshooting.md).

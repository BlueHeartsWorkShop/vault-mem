---
title: Live Monitor & Plugins
description: Local status dashboard running as MCP App and loopback Web UI with full HTTP API, search, review queue, and page management.
---

# @blueheartsworkshop/vault-mem-monitor

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[한국어](./monitor.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/docs)

## Vault Mem Console

**@blueheartsworkshop/vault-mem-monitor** (Vault Mem Console) is a local status dashboard that runs identically as an MCP App (`ui://vault-mem/dashboard.html`) inside AI IDEs and as a loopback Web UI at `127.0.0.1:4173`. It includes a built-in EN/KO language toggle.

## Delivery Modes

- **AI Clients → stdio MCP App → vault-mem-monitor**: IDE plugins register the monitor via `open_vault_monitor` / `vault_status_snapshot` / `app_get_status` / `app_run_action` / `app_search`.
- **Browser → 127.0.0.1:4173 HTTP API → vault-mem-monitor → Markdown Vault, SQLite search.db, LLM/Embed Chain**: loopback Web UI with full HTTP API surface.
- The MCP App side panel and loopback Web UI are thin UI shells. They delegate vault reads, writes, and actions to the `vault-mem` CLI `--json` subprocess. Set `VAULT_MEM_BIN` to choose the executable (it must point to the Node `vault-mem` CLI, not the Rust `vault-mem-mcp` binary); `VAULT_MEM_MONITOR_TRANSPORT=in-process` enables the in-process fallback.

```mermaid
flowchart LR
    AI["AI Clients (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|stdio MCP| MA["vault-mem-monitor (MCP App)"]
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
Browse and manage vault pages and note status.
![Vault Mem Console Vault Explorer](/images/monitor-explorer.png)

### 4. Search Inspector
Test and inspect semantic and keyword searches against the vault index.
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

> Note: `vault-mem setup <client>` registers the core `vault-mem` MCP server (search & notes). The plugin bundles below add Vault Mem Console.

- **Antigravity**: `dist/plugins/antigravity` as an aux_pane & global entrypoint.
- **Claude Code**: `claude --plugin-dir <abs>/dist/plugins/claude`.
- **Claude Desktop**: Add a `vault-mem-monitor` entry under `mcpServers` running `node --no-warnings <abs>/dist/mcp-server.mjs`.
- **Codex App**: `dist/plugins/codex` as a local plugin, or add to `~/.codex/config.toml`:
  ```toml
  [mcp_servers.vault-mem-monitor]
  command = "node"
  args = ["--no-warnings", "<abs>/dist/mcp-server.mjs"]
  ```
- **Orca**: Built-in browser panel to `http://127.0.0.1:4173` or `dist/plugins/orca/orca-mcp.json` with an absolute server path.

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

```js
import {
  createMonitorMcpServer,
  createMonitorWebServer,
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
  startMonitorWebServer,
} from "@blueheartsworkshop/vault-mem-monitor";

const status = await getVaultStatus();
console.log(status.health);

const { server, url } = await startMonitorWebServer({ port: 4173 });
console.log(url);
```

Cross‑links: [Getting Started](./getting-started.md), [Architecture](./architecture.md), [Configuration](./configuration.md), [CLI & MCP](./cli-and-mcp.md), [Troubleshooting](./troubleshooting.md).

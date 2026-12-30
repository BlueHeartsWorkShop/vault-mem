# @blueheartsworkshop/vault-mem-monitor

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[한국어](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/monitor/README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor)

A local status dashboard (**Vault Mem Console**, built with React 19 and Meta Astryx) for vault-mem. It reports provider health, scheduler and job-lock state, vault and `search.db` statistics, Git state, and recent events. It also supports maintenance actions, search tests, and `pendingSupersede` review links in the dashboard or MCP App.

The Monitor uses the same declarative configuration. It searches for `config.yaml`, `config.yml`, then `config.json` and applies allowlisted per-vault `vault-mem.yaml` overrides.

## Install

Requires Node.js 22.13.0 or newer.

```sh
npm install @blueheartsworkshop/vault-mem-monitor
```

To start the web dashboard, use the CLI package:

```sh
npm install --global @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

Open `http://127.0.0.1:4173`. The web server accepts loopback hosts only and validates loopback `Host` and `Origin` headers.

## CLI bridge transport

Since v0.7.0, the web UI and MCP App run vault operations through `vault-mem` CLI subprocesses by default. This package does not include the CLI, so install it too:

```sh
npm install --global @blueheartsworkshop/vault-mem
```

| Variable | Effect |
| :--- | :--- |
| `VAULT_MEM_BIN` | Path to the Node `vault-mem` CLI executable to run. Do not point it at the Rust `vault-mem-mcp` binary. |
| `VAULT_MEM_MONITOR_TRANSPORT=in-process` | Skip the subprocess and call `@blueheartsworkshop/vault-mem-core` directly. |

Without `VAULT_MEM_BIN`, the Monitor looks for the workspace or installed CLI package, then `vault-mem` on `PATH` and in common bin directories. If none is found, the request fails with an error instead of switching transports. MCP clients may not inherit your shell environment, so set these variables in the client's server entry.

## MCP App server

Run the bundled stdio server from the package directory:

```sh
node --no-warnings ./node_modules/@blueheartsworkshop/vault-mem-monitor/dist/mcp-server.mjs
```

Configure the absolute package path in an MCP client. The public tools are:

- `open_vault_monitor` — open the dashboard UI and return a Markdown status summary.
- `vault_status_snapshot` — return an inline status card and Markdown summary.

The dashboard uses app-only tools: `app_get_status`, `app_run_action`, `app_search`, `vault_reviews`, `vault_review_decide`, `vault_pages`, and `vault_page_status`. `app_run_action` accepts `sync`, `index`, `lint`, or `nightly`. MCP Apps support is required for the interactive UI.

The server package also includes plugin bundles under:

- `dist/plugins/claude`
- `dist/plugins/antigravity`
- `dist/plugins/codex`
- `dist/plugins/orca`

## App setup

`vault-mem setup <claude|antigravity|codex|orca>` registers the core `vault-mem` MCP server (search and notes). The plugin bundles above add the Vault Mem Console dashboard.

### Antigravity

Install the `dist/plugins/antigravity` directory as a plugin, then ask to open Vault Mem Console in the side panel.

### Claude Code / Claude Desktop

For Claude Code, load the bundle with `claude --plugin-dir <absolute path>/dist/plugins/claude`. For Claude Desktop, add a `vault-mem-monitor` entry under `mcpServers` in its config that runs `node --no-warnings <absolute path>/dist/mcp-server.mjs`. Then ask to open the vault monitor.

### Codex App

Add `dist/plugins/codex` as a local plugin. If your Codex version does not load it, add this to `~/.codex/config.toml`:

```toml
[mcp_servers.vault-mem-monitor]
command = "node"
args = ["--no-warnings", "<absolute path>/dist/mcp-server.mjs"]
```

### Orca

Run `vault-mem monitor` and open `http://127.0.0.1:4173` in Orca's built-in browser panel. To connect over MCP instead, use `dist/plugins/orca/orca-mcp.json` with an absolute server path.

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

`createMonitorWebServer()` creates an HTTP server without starting it, while `startMonitorWebServer()` starts it and returns the server, URL, and selected port. `createMonitorMcpServer()` creates the MCP App server.

## API token

Set `VAULT_MEM_MONITOR_TOKEN` to require a bearer token on web `/api/*` routes:

```sh
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor

curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" \
  http://127.0.0.1:4173/api/status
```

The `X-Vault-Mem-Token` header is also accepted.

[CLI and MCP reference](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.md) · [Configuration](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md) · [Architecture](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.md)

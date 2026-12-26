# @blueheartsworkshop/vault-mem-monitor

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[한국어](./README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor)

A monitor for vault-mem with one dashboard, available as an MCP App or as a local web page. It shows provider health, the scheduler and job lock, vault and `search.db` statistics, Git status and recent events. It can also run maintenance actions and test searches.

## Web dashboard

Requires Node.js 22.13.0 or newer. The simplest way to start it is through the [`vault-mem` CLI](../cli/README.md):

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

Open `http://127.0.0.1:4173`. The server accepts loopback addresses only and rejects requests with a non-loopback `Host` or `Origin` header.

## MCP App

```sh
npm install @blueheartsworkshop/vault-mem-monitor
```

Point your MCP client at the bundled stdio server, using an absolute path:

```json
{
  "mcpServers": {
    "vault-mem-monitor": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/project/node_modules/@blueheartsworkshop/vault-mem-monitor/dist/mcp-server.mjs"]
    }
  }
}
```

| Tool | Purpose |
| --- | --- |
| `open_vault_monitor` | Open the dashboard and return a Markdown status summary. |
| `vault_status_snapshot` | Show an inline status card and return a Markdown summary. |

The server also has app-only tools (`app_get_status`, `app_run_action`, `app_search`) used by the dashboard itself. The dashboard needs a client with MCP Apps support. The server reads the vault-mem config file and environment variables.

## Plugin bundles

The package includes self-contained plugin folders:

| Client | Folder inside the package |
| --- | --- |
| Claude Code | `dist/plugins/claude` |
| Antigravity | `dist/plugins/antigravity` |

For example, load the Claude Code plugin for one session:

```sh
claude --plugin-dir ./node_modules/@blueheartsworkshop/vault-mem-monitor/dist/plugins/claude
```

## API token

Set `VAULT_MEM_MONITOR_TOKEN` to require a token on `/api/*`:

```sh
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
```

From another shell with the same variable value:

```sh
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
```

The `X-Vault-Mem-Token` header works too. The built-in web page asks for the token when the API answers `401`, keeps it in `sessionStorage` for that tab only, and offers **Clear token** to remove it. The MCP App is not affected.

## Library

```js
import { startMonitorWebServer } from "@blueheartsworkshop/vault-mem-monitor";

const { url } = await startMonitorWebServer({ port: 4173 });
console.log(url);
```

The package also exports `createMonitorWebServer`, `createMonitorMcpServer`, `getVaultStatus`, `runMonitorAction` and `searchMonitorVault`.

[CLI & MCP reference](../../docs/cli-and-mcp.md) · [Configuration](../../docs/configuration.md#monitor-token) · [Architecture](../../docs/architecture.md#monitor)

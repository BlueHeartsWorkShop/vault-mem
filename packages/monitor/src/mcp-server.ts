import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  formatMarkdownSummary,
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
} from "./status.js";

const APP_URI = "ui://vault-mem/dashboard.html";
const APP_MIME = "text/html;profile=mcp-app";
const DEFAULT_HTML_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "dashboard.html",
);

function readDashboardHtml(): string {
  const target = process.env.VAULT_MEM_MONITOR_HTML || DEFAULT_HTML_PATH;
  return fs.readFileSync(target, "utf8");
}

export function createMonitorMcpServer(): McpServer {
  const server = new McpServer({
    name: "vault-mem-monitor",
    version: "0.1.0",
  });

  server.registerResource(
    "vault-mem-dashboard",
    APP_URI,
    {
      title: "Vault Mem Monitor Dashboard",
      description:
        "Interactive dashboard for vault-mem health, backlog, search.db stats, actions, hybrid search tester, and structured events.",
      mimeType: APP_MIME,
      _meta: { ui: { prefersBorder: false } },
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: APP_MIME,
          text: readDashboardHtml(),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    }),
  );

  server.registerTool(
    "open_vault_monitor",
    {
      title: "Open Vault Monitor",
      description:
        "Open the live vault-mem Monitor dashboard (MCP App) and return a concise Markdown status summary.",
      inputSchema: {},
      _meta: { ui: { resourceUri: APP_URI } },
    },
    async () => {
      const status = await getVaultStatus();
      return { content: [{ type: "text", text: formatMarkdownSummary(status) }] };
    },
  );

  server.registerTool(
    "vault_status_snapshot",
    {
      title: "Vault Status Snapshot",
      description:
        "Render an inline vault-mem status card and return a Markdown summary.",
      inputSchema: {},
      _meta: { ui: { resourceUri: APP_URI } },
    },
    async () => {
      const status = await getVaultStatus();
      return { content: [{ type: "text", text: formatMarkdownSummary(status) }] };
    },
  );

  server.registerTool(
    "app_get_status",
    {
      title: "Fetch Vault Status (App)",
      description: "App-only polling tool returning current vault-mem status.",
      inputSchema: {},
      _meta: { ui: { visibility: ["app"] } },
    },
    async () => {
      const status = await getVaultStatus();
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "app_run_action",
    {
      title: "Run Vault Action (App)",
      description: "App-only whitelisted action runner (sync, index, lint, nightly).",
      inputSchema: {
        action: z.enum(["sync", "index", "lint", "nightly"]),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ action }) => {
      const res = await runMonitorAction(action);
      return {
        isError: !res.ok && !res.busy,
        content: [{ type: "text", text: res.message }],
        structuredContent: res as unknown as Record<string, unknown>,
      };
    },
  );

  server.registerTool(
    "app_search",
    {
      title: "Search Vault (App)",
      description: "App-only hybrid search tester.",
      inputSchema: {
        query: z.string().min(1).max(300),
        k: z.number().int().min(1).max(10).optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ query, k = 5 }) => {
      const res = await searchMonitorVault(query, k);
      return {
        isError: !res.ok,
        content: [
          {
            type: "text",
            text: res.ok
              ? `${res.response?.results.length ?? 0} results`
              : res.error ?? "search failed",
          },
        ],
        structuredContent: res as unknown as Record<string, unknown>,
      };
    },
  );

  return server;
}

const invokedScript = process.argv[1] ? path.basename(process.argv[1]) : "";
if (invokedScript === "mcp-server.mjs" || invokedScript === "mcp-server.ts") {
  const server = createMonitorMcpServer();
  await server.connect(new StdioServerTransport());
}

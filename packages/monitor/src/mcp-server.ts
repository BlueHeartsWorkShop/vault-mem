import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ConfigOverrides } from "@blueheartsworkshop/vault-mem-core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  decideReview,
  knowledgeError,
  listMonitorPages,
  listMonitorReviews,
  readMonitorPage,
  restoreMonitorPage,
  supersedeMonitorPage,
} from "./knowledge.js";
import {
  formatMarkdownSummary,
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
} from "./status.js";

const APP_URI = "ui://vault-mem/dashboard.html";
const APP_MIME = "text/html;profile=mcp-app";

// Safe fallback paths for dashboard.html (same logic as web-server.ts)
function resolveDefaultHtmlPath(): string {
  // 1. VAULT_MEM_MONITOR_HTML env var
  if (process.env.VAULT_MEM_MONITOR_HTML) return process.env.VAULT_MEM_MONITOR_HTML;
  // 2. Next to mcp-server.ts (packages/monitor/src/)
  const srcDir = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(srcDir, "dashboard.html");
  if (fs.existsSync(candidate)) return candidate;
  // 3. Fallback: next to monitor/dist/dashboard.html
  const distCandidate = path.resolve(srcDir, "../dist/dashboard.html");
  if (fs.existsSync(distCandidate)) return distCandidate;
  // 4. Fallback: relative to project root
  const rootCandidate = path.resolve(srcDir, "../../monitor/dist/dashboard.html");
  if (fs.existsSync(rootCandidate)) return rootCandidate;
  // Fall back to the computed path even if it doesn't exist (will be handled by caller)
  return path.resolve(srcDir, "dashboard.html");
}

const DEFAULT_HTML_PATH = resolveDefaultHtmlPath();

function readDashboardHtml(): string {
  let target = process.env.VAULT_MEM_MONITOR_HTML || DEFAULT_HTML_PATH;
  if (!fs.existsSync(target)) {
    // Last resort: try common locations
    const candidates = [
      process.env.VAULT_MEM_MONITOR_HTML,
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "dashboard.html"),
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/dashboard.html"),
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../monitor/dist/dashboard.html"),
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) {
        target = c;
        break;
      }
    }
  }
  if (!fs.existsSync(target)) {
    throw new Error(
      "Monitor dashboard HTML not found; rebuild @blueheartsworkshop/vault-mem or check VAULT_MEM_MONITOR_HTML.",
    );
  }
  return fs.readFileSync(target, "utf8");
}

async function knowledgeResult(run: () => Record<string, unknown> | Promise<Record<string, unknown>>) {
  try {
    return { content: [{ type: "text" as const, text: "ok" }], structuredContent: await run() };
  } catch (err) {
    const { message } = knowledgeError(err);
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
      structuredContent: { ok: false, error: message },
    };
  }
}

export function registerMonitorTools(server: McpServer, configOverrides?: ConfigOverrides): void {
  const appOnly = { ui: { visibility: ["app"] } };

  server.registerResource(
    "vault-mem-dashboard",
    APP_URI,
    {
      title: "Vault Mem Monitor Dashboard",
      description:
        "Interactive dashboard for vault-mem health, backlog, search.db stats, actions, hybrid search tester, and structured events.",
      mimeType: APP_MIME,
      _meta: {
        ui: { prefersBorder: false },
        "com.google.antigravity/ui": { scrollable: false },
      },
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: APP_MIME,
          text: readDashboardHtml(),
          _meta: {
            ui: { prefersBorder: false },
            "com.google.antigravity/ui": { scrollable: false },
          },
        },
      ],
    }),
  );

  server.registerTool(
    "open_vault_monitor",
    {
      title: "Vault Mem Monitor",
      description:
        "Open the live vault-mem Monitor dashboard (MCP App) in the side panel or full page and return a concise Markdown status summary.",
      inputSchema: {},
      _meta: {
        ui: { resourceUri: APP_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Vault Mem Monitor" },
            { type: "global", title: "Vault Mem Monitor" },
          ],
        },
      },
    },
    async () => {
      const status = await getVaultStatus(configOverrides);
      return {
        content: [{ type: "text", text: formatMarkdownSummary(status) }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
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
      const status = await getVaultStatus(configOverrides);
      return {
        content: [{ type: "text", text: formatMarkdownSummary(status) }],
        structuredContent: status as unknown as Record<string, unknown>,
      };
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
      const status = await getVaultStatus(configOverrides);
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
      const res = await runMonitorAction(action, configOverrides);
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
        k: z.number().int().min(1).max(20).optional(),
        includeSuperseded: z.boolean().optional(),
        project: z.string().max(120).optional(),
        category: z.string().max(60).optional(),
        tag: z.string().max(120).optional(),
        since: z.string().max(20).optional(),
      },
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ query, k = 5, includeSuperseded, project, category, tag, since }) => {
      const res = await searchMonitorVault(query, k, configOverrides, includeSuperseded, {
        project,
        category,
        tag,
        since,
      });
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

  server.registerTool("vault_reviews", {
    title: "List Pending Reviews", inputSchema: {}, _meta: appOnly,
  }, () => knowledgeResult(() => listMonitorReviews(configOverrides)));

  server.registerTool("vault_review_decide", {
    title: "Decide a Review",
    inputSchema: { action: z.enum(["approve", "dismiss"]), id: z.string().trim().min(1) },
    _meta: appOnly,
  }, ({ action, id }) => knowledgeResult(() => decideReview(action, id, configOverrides)));

  server.registerTool("vault_pages", {
    title: "Browse Vault Pages",
    inputSchema: { rel: z.string().trim().min(1).optional() },
    _meta: appOnly,
  }, ({ rel }) => knowledgeResult(async () => {
    if (rel === undefined) return listMonitorPages(configOverrides);
    const page = await readMonitorPage(rel, configOverrides);
    if (!page) throw new Error(`Page not found: ${rel}`);
    return { page };
  }));

  server.registerTool("vault_page_status", {
    title: "Change Page Status",
    inputSchema: {
      action: z.enum(["supersede", "restore"]),
      rel: z.string().trim().min(1),
      by: z.string().trim().min(1).optional(),
    },
    _meta: appOnly,
  }, ({ action, rel, by }) => knowledgeResult(() => action === "restore"
    ? restoreMonitorPage(rel, configOverrides)
    : supersedeMonitorPage(rel, by, configOverrides)));
}

export function createMonitorMcpServer(configOverrides?: ConfigOverrides): McpServer {
  const server = new McpServer({
    name: "vault-mem-monitor",
    version: "0.9.1",
  });
  registerMonitorTools(server, configOverrides);
  return server;
}

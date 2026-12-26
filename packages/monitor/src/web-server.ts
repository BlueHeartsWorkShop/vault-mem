import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { VaultMemConfig } from "@vault-mem/core";
import {
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
} from "./status.js";

export interface WebServerOptions {
  port?: number;
  host?: string;
  configOverrides?: Partial<VaultMemConfig> & { configPath?: string };
  htmlPath?: string;
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const isLoopback =
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1";
    if (!isLoopback) return false;
    if (hostHeader && parsed.host !== hostHeader) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, code: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(body);
}

export function createMonitorWebServer(options: WebServerOptions = {}): http.Server {
  const defaultHtml = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "dashboard.html",
  );
  const htmlFile = options.htmlPath ?? defaultHtml;

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin, req.headers.host)) {
      sendJson(res, 403, { ok: false, error: "Forbidden origin" });
      return;
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      if (!fs.existsSync(htmlFile)) {
        sendJson(res, 404, { ok: false, error: "dashboard.html not built" });
        return;
      }
      const html = fs.readFileSync(htmlFile, "utf8");
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
      });
      res.end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      try {
        const status = await getVaultStatus(options.configOverrides);
        sendJson(res, 200, status);
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/action") {
      try {
        const body = await readJsonBody(req);
        const action = String(body.action ?? "");
        const result = await runMonitorAction(action, options.configOverrides);
        sendJson(res, result.ok ? 200 : result.busy ? 409 : 400, result);
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/search") {
      try {
        const body = await readJsonBody(req);
        const query = String(body.query ?? "");
        const k = Number(body.k ?? 5);
        const result = await searchMonitorVault(
          query,
          Number.isFinite(k) ? k : 5,
          options.configOverrides,
        );
        sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  });
}

export async function startMonitorWebServer(
  options: WebServerOptions = {},
): Promise<{ server: http.Server; url: string; port: number }> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4173;
  const server = createMonitorWebServer(options);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  return { server, url: `http://${host}:${actualPort}`, port: actualPort };
}

const invokedScript = process.argv[1] ? path.basename(process.argv[1]) : "";
if (invokedScript === "web-server.mjs" || invokedScript === "web-server.ts") {
  const portArg = Number(process.env.VAULT_MEM_MONITOR_PORT ?? 4173);
  const { url } = await startMonitorWebServer({ port: portArg });
  console.log(`vault-mem monitor listening on ${url} (loopback only)`);
}

import fs from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ConfigOverrides } from "@blueheartsworkshop/vault-mem-core";
import {
  decideReview,
  knowledgeError,
  listMonitorPages,
  listMonitorReviews,
  readMonitorPage,
  requiredString,
  restoreMonitorPage,
  supersedeMonitorPage,
} from "./knowledge.js";
import {
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
} from "./status.js";

export interface WebServerOptions {
  port?: number;
  host?: string;
  configOverrides?: ConfigOverrides;
  htmlPath?: string;
  token?: string;
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const isLoopback =
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]";
    if (!isLoopback) return false;
    if (hostHeader && parsed.host !== hostHeader) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  try {
    const parsed = new URL(`http://${hostHeader}`);
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("Payload Too Large");
    this.name = "PayloadTooLargeError";
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalLength = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (totalLength + buf.length > 65536) {
      throw new PayloadTooLargeError();
    }
    totalLength += buf.length;
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new Error("Invalid JSON body");
  }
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
  const token = options.token ?? (process.env.VAULT_MEM_MONITOR_TOKEN?.trim() || undefined);
  const defaultHtml = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "dashboard.html",
  );
  // Resolve dashboard.html path with fallbacks for different bundle locations
  let htmlFile: string | undefined;
  // 1. User-provided htmlPath
  if (options.htmlPath) {
    htmlFile = options.htmlPath;
  }
  // 2. VAULT_MEM_MONITOR_HTML env var
  if (!htmlFile && process.env.VAULT_MEM_MONITOR_HTML) {
    htmlFile = process.env.VAULT_MEM_MONITOR_HTML;
  }
  // 3. Next to this web-server.mjs (packages/monitor/dist/)
  if (!htmlFile) {
    htmlFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "dashboard.html");
  }
  // 4. Fallback: next to monitor/dist/dashboard.html when bundled into cli.mjs
  if (!fs.existsSync(htmlFile)) {
    htmlFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../monitor/dist/dashboard.html");
  }
  const resolvedHtmlFile = htmlFile ?? defaultHtml;

  return http.createServer(async (req, res) => {
    // --- DNS Rebinding Protection: validate Host header FIRST ---
    if (!isAllowedHost(req.headers.host)) {
      sendJson(res, 403, { ok: false, error: "Forbidden host" });
      return;
    }
    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      sendJson(res, 400, { ok: false, error: "Invalid URL" });
      return;
    }
    const origin = req.headers.origin;
    // Origin validation: if present, must be loopback and match Host
    if (origin) {
      if (!isAllowedOrigin(origin, req.headers.host)) {
        sendJson(res, 403, { ok: false, error: "Forbidden origin" });
        return;
      }
    }

    if (token && url.pathname.startsWith("/api/")) {
      const authorization = req.headers.authorization;
      const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
      const supplied = bearer ?? req.headers["x-vault-mem-token"];
      const suppliedToken = Array.isArray(supplied) ? supplied[0] : supplied;
      const expected = Buffer.from(token);
      const actual = Buffer.from(suppliedToken ?? "");
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const htmlFileToUse = fs.existsSync(resolvedHtmlFile) ? resolvedHtmlFile : defaultHtml;
      if (!fs.existsSync(htmlFileToUse)) {
        sendJson(res, 404, { ok: false, error: "dashboard.html not built" });
        return;
      }
      let html;
      try {
        html = fs.readFileSync(htmlFileToUse, "utf8");
      } catch {
        sendJson(res, 500, { ok: false, error: "Failed to read dashboard.html" });
        return;
      }
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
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
        const code = err instanceof PayloadTooLargeError ? 413 : 400;
        sendJson(res, code, {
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
        if (body.includeSuperseded !== undefined && typeof body.includeSuperseded !== "boolean") {
          throw new Error("includeSuperseded must be a boolean.");
        }
        const readOptFilter = (name: string): string | undefined => {
          const val = body[name];
          if (val === undefined) return undefined;
          if (typeof val !== "string") throw new Error(`${name} must be a string.`);
          const trimmed = val.trim();
          return trimmed || undefined;
        };
        const filters = {
          project: readOptFilter("project"),
          category: readOptFilter("category"),
          tag: readOptFilter("tag"),
          since: readOptFilter("since"),
        };
        const result = await searchMonitorVault(
          query,
          Number.isFinite(k) ? k : 5,
          options.configOverrides,
          body.includeSuperseded,
          filters,
        );
        sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        const code = err instanceof PayloadTooLargeError ? 413 : 400;
        sendJson(res, code, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    const route = `${req.method} ${url.pathname}`;
    try {
      switch (route) {
        case "GET /api/reviews":
          sendJson(res, 200, await listMonitorReviews(options.configOverrides));
          return;
        case "POST /api/reviews/approve":
        case "POST /api/reviews/dismiss": {
          const { id } = await readJsonBody(req);
          const action = route.endsWith("/approve") ? "approve" : "dismiss";
          const result = await decideReview(action, requiredString(id, "id"), options.configOverrides);
          sendJson(res, 200, result);
          return;
        }
        case "GET /api/pages":
          sendJson(res, 200, await listMonitorPages(options.configOverrides));
          return;
        case "GET /api/page": {
          const rel = requiredString(url.searchParams.get("rel"), "rel");
          const page = await readMonitorPage(rel, options.configOverrides);
          if (!page) {
            sendJson(res, 404, { ok: false, error: `Page not found: ${rel}` });
            return;
          }
          sendJson(res, 200, { page });
          return;
        }
        case "POST /api/pages/supersede":
        case "POST /api/pages/restore": {
          const body = await readJsonBody(req);
          const rel = requiredString(body.rel, "rel");
          const result = route.endsWith("/restore")
            ? await restoreMonitorPage(rel, options.configOverrides)
            : await supersedeMonitorPage(
              rel, body.by === undefined ? undefined : requiredString(body.by, "by"), options.configOverrides,
            );
          sendJson(res, 200, result);
          return;
        }
      }
    } catch (err) {
      const error = knowledgeError(err);
      sendJson(res, err instanceof PayloadTooLargeError ? 413 : error.status, { ok: false, error: error.message });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  });
}

export async function startMonitorWebServer(
  options: WebServerOptions = {},
): Promise<{ server: http.Server; url: string; port: number }> {
  const host = options.host ?? "127.0.0.1";
  const allowedHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
  if (!allowedHosts.has(host)) {
    throw new Error(`Monitor host must be loopback: ${host}. Allowed: 127.0.0.1, localhost, ::1, [::1]`);
  }
  const port = options.port ?? 4173;
  const listenHost = host === "[::1]" ? "::1" : host;
  const server = createMonitorWebServer(options);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, listenHost, () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const urlHost = listenHost === "::1" ? "[::1]" : listenHost;
  return { server, url: `http://${urlHost}:${actualPort}`, port: actualPort };
}

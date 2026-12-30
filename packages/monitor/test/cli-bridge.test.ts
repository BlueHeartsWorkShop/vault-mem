import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  acquireJobLock,
  enqueueSupersedeReviews,
  initVault,
  loadConfig,
  type PendingReview,
  type SearchResponse,
} from "@blueheartsworkshop/vault-mem-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMonitorMcpServer, startMonitorWebServer } from "../src/index.js";

let root: string;
let closeWeb: (() => Promise<void>) | undefined;
let client: Client | undefined;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vm-cli-bridge-")));
  vi.stubEnv("VAULT_MEM_BIN", undefined);
  vi.stubEnv("VAULT_MEM_MONITOR_TRANSPORT", undefined);
  vi.stubEnv("VAULT_MEM_MONITOR_TOKEN", undefined);
});

afterEach(async () => {
  await client?.close();
  await closeWeb?.();
  client = undefined;
  closeWeb = undefined;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

async function startWeb(configOverrides?: { vault?: string; configPath?: string }) {
  const { server, url } = await startMonitorWebServer({ port: 0, configOverrides });
  closeWeb = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return async (route: string, body?: Record<string, unknown>, status = 200) => {
    const res = await fetch(`${url}/api${route}`, body === undefined ? undefined : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(status);
    return json;
  };
}

it("invokes VAULT_MEM_BIN from web routes and MCP tools", async () => {
  const log = path.join(root, "argv.jsonl");
  const spyBody = `const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
console.log(JSON.stringify(args[0] === "pages" ? [{ rel: "spy.md" }] : { source: "cli-spy" }));
`;
  let bin: string;
  if (process.platform === "win32") {
    // Windows cannot execute a shebang script; use a .cmd wrapper around node.
    const spyScript = path.join(root, "vault-mem-spy.mjs");
    fs.writeFileSync(spyScript, `import fs from "node:fs";
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
console.log(JSON.stringify(args[0] === "pages" ? [{ rel: "spy.md" }] : { source: "cli-spy" }));
`);
    bin = path.join(root, "vault-mem-spy.cmd");
    fs.writeFileSync(bin, `@echo off\r\n"${process.execPath}" "${spyScript}" %*\r\n`);
  } else {
    bin = path.join(root, "vault-mem-spy");
    fs.writeFileSync(bin, `#!/usr/bin/env node\n${spyBody}`, { mode: 0o755 });
  }
  vi.stubEnv("VAULT_MEM_BIN", bin);

  const vault = path.join(root, "vault with spaces");
  const configPath = path.join(root, "config.yaml");
  const web = await startWeb({ vault, configPath });
  expect(await web("/status")).toEqual({ source: "cli-spy" });
  expect(await web("/pages")).toEqual({ pages: [{ rel: "spy.md" }] });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createMonitorMcpServer().connect(serverTransport);
  client = new Client({ name: "bridge-test", version: "1" });
  await client.connect(clientTransport);
  expect((await client.callTool({ name: "app_get_status" })).structuredContent)
    .toEqual({ source: "cli-spy" });
  expect((await client.callTool({ name: "vault_pages" })).structuredContent)
    .toEqual({ pages: [{ rel: "spy.md" }] });

  initVault(vault, { locale: "en", initGit: false });
  vi.stubEnv("VAULT_MEM_MONITOR_TRANSPORT", "in-process");
  expect(await web("/pages")).toEqual({ pages: [] });

  expect(fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line))).toEqual([
    ["status", "--json", "--config", configPath, "--vault", vault],
    ["pages", "--json", "--config", configPath, "--vault", vault],
    ["status", "--json"],
    ["pages", "--json"],
  ]);
});

it("uses the built CLI for status, knowledge management, search, and actions", async () => {
  const vault = path.join(root, "vault");
  const configPath = path.join(root, "config.json");
  fs.writeFileSync(configPath, JSON.stringify({
    vault,
    llm: { url: "http://127.0.0.1:1/v1", timeoutMs: 1000 },
    embed: { enabled: false },
  }));
  vi.stubEnv("VAULT_MEM_CONFIG", configPath);
  vi.stubEnv("VAULT_MEM_VAULT", undefined);
  vi.stubEnv("VAULT_MEM_EMBED_ENABLED", "false");
  vi.stubEnv("VAULT_MEM_LLM_URL", undefined);
  vi.stubEnv("VAULT_MEM_LLM_FALLBACK_URL", undefined);
  initVault(vault, { locale: "en", initGit: false });

  const old = "wiki/decisions/old.md";
  const current = "wiki/decisions/current.md";
  const other = "wiki/decisions/other.md";
  for (const [rel, title, body] of [
    [old, "Old", "Routing with zebraneedle."],
    [current, "Current", "Routing through the proxy."],
    [other, "Other", "Routing by hand."],
  ]) {
    fs.writeFileSync(path.join(vault, rel), `---\ntitle: ${title}\nstatus: active\n---\n\n${body}\n`);
  }
  expect(enqueueSupersedeReviews(loadConfig(), current, [old, other])).toHaveLength(2);

  const web = await startWeb();
  expect(await web("/action", { action: "index" })).toMatchObject({ ok: true, action: "index" });
  const lint = await web("/action", { action: "lint" });
  expect(lint).toMatchObject({ ok: true, action: "lint", message: expect.stringMatching(/^lint done \(/) });
  expect(await web("/status")).toMatchObject({ vaultPath: vault, pendingReviews: 2, supersededPages: 0 });
  expect((await web("/pages")).pages).toEqual(expect.arrayContaining([
    expect.objectContaining({ rel: old, status: "active" }),
    expect.objectContaining({ rel: current, status: "active" }),
  ]));
  const pageRoute = (rel: string) => `/page?rel=${encodeURIComponent(rel)}`;
  expect((await web(pageRoute(old))).page.body).toContain("zebraneedle");
  expect(await web(pageRoute("wiki/decisions/missing.md"), undefined, 404)).toMatchObject({ ok: false });
  expect(await web(pageRoute("--json"), undefined, 400)).toEqual({ ok: false, error: "Invalid wiki path." });

  const searchRels = async () => {
    const result = await web("/search", { query: "zebraneedle", includeSuperseded: false });
    const response: SearchResponse = result.response;
    expect(result).toMatchObject({ ok: true, query: "zebraneedle", ...response });
    return response.results.map((entry) => entry.rel);
  };
  expect(await searchRels()).toContain(old);
  expect(await web("/search", { query: "--zebraneedle" })).toMatchObject({ ok: true, query: "--zebraneedle" });

  const tool = async (name: string, args?: Record<string, unknown>) => {
    const result = await client!.callTool({ name, arguments: args });
    expect(result.isError, JSON.stringify(result)).toBeFalsy();
    return result.structuredContent;
  };
  const plugin = fileURLToPath(new URL("../dist/plugins/codex/dist/mcp-server.mjs", import.meta.url));
  client = new Client({ name: "bridge-test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--no-warnings", plugin],
    env: { VAULT_MEM_CONFIG: configPath, VAULT_MEM_EMBED_ENABLED: "false" },
  }));
  expect(await tool("app_get_status")).toMatchObject({ vaultPath: vault, pendingReviews: 2 });

  const lock = acquireJobLock(vault, "review-holder", "review")!;
  try {
    expect(await web("/pages/supersede", { rel: old, by: current }, 400))
      .toEqual({ ok: false, error: "Another vault-mem review operation is already running." });
    expect((await web(pageRoute(old))).page.status).toBe("active");
  } finally {
    lock.release();
  }

  expect(await tool("vault_page_status", { action: "supersede", rel: old, by: current }))
    .toEqual({ ok: true, path: old });
  expect(await searchRels()).not.toContain(old);
  expect((await web(pageRoute(current))).page.replaces).toContain(old);
  expect(await web("/pages/restore", { rel: old })).toEqual({ ok: true, page: { ok: true, rel: old } });
  expect(await searchRels()).toContain(old);
  expect(await web("/pages/restore", { rel: "wiki/decisions/missing.md" }, 404))
    .toEqual({ ok: false, error: "Page not found." });

  const { reviews } = await web("/reviews") as { reviews: PendingReview[] };
  const approved = reviews.find((review) => review.oldRel === old)!;
  const dismissed = reviews.find((review) => review.oldRel === other)!;
  expect(await tool("vault_review_decide", { action: "dismiss", id: dismissed.id }))
    .toEqual({ ok: true, dismissed: { ok: true } });
  const { comparison, contentDiff, ...queuedReview } = approved;
  expect(comparison).toBeDefined();
  expect(contentDiff).toBeDefined();
  expect(await web("/reviews/approve", { id: approved.id })).toEqual({ ok: true, review: queuedReview });
  expect(await tool("vault_reviews")).toEqual({ reviews: [] });
  expect(await web("/reviews/approve", { id: "missing" }, 404)).toEqual({ ok: false, error: "Review not found." });

  const job = acquireJobLock(vault, "job-holder")!;
  try {
    expect(await web("/action", { action: "lint" }, 409))
      .toMatchObject({ ok: false, busy: true, action: "lint" });
  } finally {
    job.release();
  }
});

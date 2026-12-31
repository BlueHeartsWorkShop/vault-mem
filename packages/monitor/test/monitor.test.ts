import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileURLToPath } from "node:url";
import {
  buildIndex,
  enqueueSupersedeReviews,
  initVault,
  VaultMemConfigSchema,
  type PendingReview,
  type SearchResponse,
  type VaultPageDetail,
  type VaultPageSummary,
} from "@blueheartsworkshop/vault-mem-core";
import {
  formatMarkdownSummary,
  getVaultStatus,
  startMonitorWebServer,
} from "../src/index.js";

const dashboardPath = fileURLToPath(new URL("../dist/dashboard.html", import.meta.url));

describe("@blueheartsworkshop/vault-mem-monitor", () => {
  it("shows the reachable fallback model and localizes the primary's missing model", async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-chain-"));
    const primaryUrl = "http://primary.local/v1";
    vi.stubGlobal("fetch", async (url: string) => Response.json({
      data: [{ id: url.startsWith(primaryUrl) ? "other-model" : "fallback-model" }],
    }));
    try {
      const status = await getVaultStatus({
        vault,
        configPath: path.join(vault, "config.yaml"),
        llm: VaultMemConfigSchema.parse({ llm: {
          url: primaryUrl,
          model: "primary-model",
          fallbacks: [{ url: "http://fallback.local/v1", model: "fallback-model" }],
        } }).llm,
      });
      expect(status.models.llm).toBe("fallback-model");
      expect(formatMarkdownSummary(status, "en")).toContain("Primary · Model missing");
      expect(formatMarkdownSummary(status, "ko")).toContain("기본 · 모델 없음");
    } finally {
      vi.unstubAllGlobals();
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("produces English and Korean summaries and blocks disallowed Origins", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const status = await getVaultStatus({
        vault: dir,
        llm: {
          provider: "openai-compatible",
          url: "http://127.0.0.1:59999/v1",
          model: "none",
          timeoutMs: 1000,
        },
      });

      const enMd = formatMarkdownSummary(status, "en");
      const koMd = formatMarkdownSummary(status, "ko");
      expect(enMd).toContain("Vault Mem Monitor");
      expect(koMd).toContain("Vault Mem 모니터");

      const htmlPath = path.resolve(
        path.dirname(fileURLToPath(new URL(import.meta.url))),
        "../dist/dashboard.html",
      );
      const html = fs.readFileSync(htmlPath, "utf8");
      expect(html).toContain('id="language-toggle" role="group" aria-label="Language"');
      expect(html).toContain('data-lang="en" aria-pressed="true"');
      expect(html).toContain('data-lang="ko" aria-pressed="false"');

      const { server, url } = await startMonitorWebServer({
        port: 0,
        htmlPath,
        configOverrides: { vault: dir },
      });
      try {
        const okRes = await fetch(`${url}/api/status`);
        expect(okRes.status).toBe(200);
        expect(await okRes.json()).toMatchObject({
          knowledgeGaps: { totalQueries: 0, totalEvents: 0, zeroHitQueries: 0, weakQueries: 0, topGaps: [] },
        });

        const badOrigin = await fetch(`${url}/api/status`, {
          headers: { origin: "https://evil.example.com" },
        });
        expect(badOrigin.status).toBe(403);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ships a plugin bundle for each of the four apps", () => {
    const plugins = fileURLToPath(new URL("../dist/plugins", import.meta.url));
    const { version } = JSON.parse(
      fs.readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
    ) as { version: string };
    const expected = {
      antigravity: ["plugin.json", "mcp_config.json", "dist/dashboard.html"],
      claude: [".claude-plugin/plugin.json", ".mcp.json", "dist/dashboard.html"],
      codex: ["plugin.json", ".codex-plugin/plugin.json", "mcp.json", "dist/dashboard.html", "assets/logo.svg"],
      orca: ["orca-mcp.json", "README.md", "dist/web-server.mjs", "dist/dashboard.html", "assets/logo.svg"],
    };
    for (const [app, files] of Object.entries(expected)) {
      for (const file of [...files, "dist/mcp-server.mjs"]) {
        expect(fs.existsSync(path.join(plugins, app, file)), `${app}/${file}`).toBe(true);
      }
    }
    const read = (file: string) => JSON.parse(fs.readFileSync(path.join(plugins, file), "utf8"));
    for (const file of ["antigravity/plugin.json", "claude/.claude-plugin/plugin.json", "codex/plugin.json"]) {
      expect(read(file)).toMatchObject({ version, displayName: "Vault Mem Console" });
    }
    expect(read("codex/.codex-plugin/plugin.json").version).toBe(version);
    expect(read("codex/plugin.json").extensions).toHaveProperty(["com.openai"]);
    for (const file of ["codex/mcp.json", "orca/orca-mcp.json"]) {
      expect(read(file).mcpServers["vault-mem-monitor"].args).toContain("./dist/mcp-server.mjs");
    }
    expect(fs.readFileSync(dashboardPath, "utf8")).toContain("Vault Mem Console");
  });

  it("emits Antigravity plugin metadata with UI entrypoints, logo, and short server key", () => {
    const agyDir = path.resolve(
      path.dirname(fileURLToPath(new URL(import.meta.url))),
      "../dist/plugins/antigravity",
    );
    const pluginJson = JSON.parse(
      fs.readFileSync(path.join(agyDir, "plugin.json"), "utf8"),
    ) as {
      logo?: string;
      suggestedPrompts?: string[];
      author?: { name?: string };
    };
    expect(pluginJson.logo).toBe("assets/logo.svg");
    expect(pluginJson.author?.name).toBe("BlueHeartsWorkShop");
    expect(pluginJson.suggestedPrompts?.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(agyDir, "assets", "logo.svg"))).toBe(true);

    const mcpConfig = JSON.parse(
      fs.readFileSync(path.join(agyDir, "mcp_config.json"), "utf8"),
    ) as { mcpServers: Record<string, unknown> };
    expect(mcpConfig.mcpServers).toHaveProperty("monitor");

    const serverBundle = fs.readFileSync(
      path.join(agyDir, "dist", "mcp-server.mjs"),
      "utf8",
    );
    expect(serverBundle).toContain("com.google.antigravity/ui");
    expect(serverBundle).toContain("aux_pane");
    expect(serverBundle).toContain("global");
  });
});

describe("Knowledge Management API", () => {
  const legacy = "wiki/decisions/legacy-cache.md";
  const older = "wiki/decisions/older-cache.md";
  const current = "wiki/decisions/current-cache.md";
  let dir: string;
  let url: string;
  let close: () => Promise<void>;

  function seed(rel: string, title: string, body: string): void {
    fs.writeFileSync(
      path.join(dir, rel),
      ["---", `title: ${title}`, "tags: [cache, routing]", "status: active", "---", "", body, ""].join("\n"),
    );
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-api-"));
    initVault(dir, { locale: "en", initGit: false });
    const cfg = VaultMemConfigSchema.parse({ vault: dir });
    seed(legacy, "Legacy Cache Routing", "Route cache traffic with zebraneedle.");
    seed(older, "Older Cache Routing", "Route cache traffic by hand.");
    seed(current, "Current Cache Routing", "Route cache traffic through the proxy.");
    expect(enqueueSupersedeReviews(cfg, current, [legacy, older])).toHaveLength(2);
    await buildIndex(dir, { tokenizer: cfg.tokenizer });
    const started = await startMonitorWebServer({ port: 0, htmlPath: dashboardPath, configOverrides: cfg });
    url = started.url;
    close = () => new Promise<void>((resolve) => started.server.close(() => resolve()));
  });

  afterEach(async () => {
    if (close) await close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function get<T>(route: string): Promise<T> {
    const res = await fetch(url + route);
    expect(res.status).toBe(200);
    return (await res.json()) as T;
  }

  const send = (route: string, body: Record<string, unknown>) =>
    fetch(url + route, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const reviews = async () => (await get<{ reviews: PendingReview[] }>("/api/reviews")).reviews;
  const page = async (rel: string) =>
    (await get<{ page: VaultPageDetail }>(`/api/page?rel=${encodeURIComponent(rel)}`)).page;
  const searchRels = async (includeSuperseded: boolean) => {
    const res = await send("/api/search", { query: "zebraneedle", k: 5, includeSuperseded });
    expect(res.status).toBe(200);
    const { response } = (await res.json()) as { response: SearchResponse };
    return response.results.map((result) => result.rel);
  };

  it("lists, approves, and dismisses pending reviews", async () => {
    const pending = await reviews();
    expect(pending.map((review) => review.oldRel).sort()).toEqual([legacy, older]);
    const approved = pending.find((review) => review.oldRel === legacy)!;
    const dismissed = pending.find((review) => review.oldRel === older)!;

    expect((await send("/api/reviews/approve", { id: approved.id })).status).toBe(200);
    expect((await page(legacy)).status).toBe("superseded");
    expect((await reviews()).map((review) => review.id)).toEqual([dismissed.id]);

    expect((await send("/api/reviews/dismiss", { id: dismissed.id })).status).toBe(200);
    expect((await page(older)).status).toBe("active");
    expect(await reviews()).toEqual([]);

    expect((await send("/api/reviews/approve", { id: approved.id })).status).toBe(404);
    expect((await send("/api/reviews/dismiss", {})).status).toBe(400);
  });

  it("lists and reads pages, rejecting missing or unsafe paths", async () => {
    const { pages } = await get<{ pages: VaultPageSummary[] }>("/api/pages");
    expect(pages.map((item) => item.rel)).toEqual(expect.arrayContaining([legacy, older, current]));

    const detail = await page(current);
    expect(detail.title).toBe("Current Cache Routing");
    expect(detail.tags).toEqual(["cache", "routing"]);
    expect(detail.body).toContain("through the proxy");

    expect((await fetch(`${url}/api/page?rel=wiki/decisions/missing.md`)).status).toBe(404);
    expect((await fetch(`${url}/api/page?rel=${encodeURIComponent("../outside.md")}`)).status).toBe(400);
  });

  it("supersedes and restores a page, honouring includeSuperseded in search", async () => {
    expect((await send("/api/pages/supersede", { rel: legacy, by: current })).status).toBe(200);
    expect((await page(legacy)).status).toBe("superseded");
    expect((await page(current)).replaces).toContain(legacy);

    expect(await searchRels(true)).toContain(legacy);
    expect(await searchRels(false)).not.toContain(legacy);

    expect((await send("/api/pages/restore", { rel: legacy })).status).toBe(200);
    const restored = await page(legacy);
    expect(restored.status).toBe("active");
    expect(restored.supersededBy).toBe("");
    expect(await searchRels(false)).toContain(legacy);
  });

  it("exposes stale reviews from lint and verifies them via /api/reviews/approve", async () => {
    const staleRel = "wiki/projects/expiring-note.md";
    seed(staleRel, "Expiring Note", "Check validity window.");
    const full = path.join(dir, staleRel);
    fs.writeFileSync(
      full,
      ["---", "title: Expiring Note", "tags: [ops]", "status: active", "valid_until: 2020-01-01", "---", "", "Check validity window.", ""].join("\n"),
    );
    expect((await send("/api/action", { action: "lint" })).status).toBe(200);
    const pending = await reviews();
    const staleReview = pending.find((r) => r.kind === "stale" && r.oldRel === staleRel);
    expect(staleReview).toBeDefined();
    expect(staleReview?.staleReason).toBe("expired");
    expect((await send("/api/reviews/approve", { id: staleReview!.id })).status).toBe(200);
    const updated = await page(staleRel);
    expect(updated.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await reviews()).some((r) => r.id === staleReview!.id)).toBe(false);
  });

  it("ships all five console tabs in dashboard.html", () => {
    const html = fs.readFileSync(dashboardPath, "utf8");
    for (const tab of ["overview", "reviews", "explorer", "search", "activity"]) {
      expect(html).toContain(`id="tab-${tab}"`);
    }
  });

  it("returns backlinks and outgoingLinks on GET /api/page", async () => {
    // Add a new page that links to `current` via wikilink
    fs.writeFileSync(
      path.join(dir, "wiki/projects/consumer.md"),
      "# Consumer\n\nReferences [[current-cache]].\n",
    );
    await buildIndex(dir, { tokenizer: VaultMemConfigSchema.parse({ vault: dir }).tokenizer });
    const backlinksPage = await page(current);
    expect(backlinksPage.backlinks).toEqual([
      expect.objectContaining({ rel: "wiki/projects/consumer.md", kind: "wikilink" })
    ]);
    const consumerPage = await page("wiki/projects/consumer.md");
    expect(consumerPage.outgoingLinks).toEqual([
      expect.objectContaining({ rel: current, kind: "wikilink" }),
    ]);
  });
});

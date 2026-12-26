import { App } from "@modelcontextprotocol/ext-apps";

interface MonitorStatus {
  generatedAt: string;
  locale: "en" | "ko";
  vaultPath: string;
  health: "ok" | "warn" | "error";
  llm: { online: boolean; provider: string; modelReachable: boolean; url: string };
  embed: { online: boolean; provider: string; modelReachable: boolean } | null;
  scheduler: { backend: string; loaded: boolean; state: string };
  jobLock: { active: boolean; stale: boolean; command: string | null; pid: number | null; elapsedSec: number };
  runtime: {
    lastError: { timestamp: string; job: string; message: string } | null;
    schedule: { nightly: { day: string; tries: number }; weekly: { day: string; tries: number } };
  };
  vault: { wikiTotal: number; superseded: number; rawTotal: number; uncompiledCount: number; pendingTurns: number };
  searchDb: { bytes: number; pages: number; chunks: number; embeddedChunks: number; schemaVersion: number };
  git: { branch: string; dirtyCount: number };
  events: Array<{ timestamp: string; level: string; job: string; message: string }>;
}

const root = document.getElementById("app") as HTMLElement;
let lastActionMessage = "";
let searchResults: Array<{ title: string; rel: string; score: number; text: string }> = [];
let searchMeta = "";

// MCP App iframe mode support (v2.2.0 API)
let mcpApp: App | null = null;
let mcpAppMode = false; // true = running inside MCP App iframe, false = standalone loopback web server

async function detectMcpAppMode(): Promise<boolean> {
  if (window.parent !== window) {
    try {
      const app = new App({ name: "vault-mem-monitor", version: "0.1.1" });
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("MCP App timeout")), 800),
      );
      await Promise.race([app.connect(), timeout]);
      mcpApp = app;
      mcpAppMode = true;
      return true;
    } catch {
      mcpApp = null;
    }
  }
  mcpAppMode = false;
  return false;
}

const modeReady = detectMcpAppMode();

// Helper: call a server tool via MCP App
async function callMcpServerTool(
  name: "app_get_status" | "app_run_action" | "app_search",
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  await modeReady;
  if (!mcpAppMode || !mcpApp) throw new Error("MCP App not available");
  const result = await mcpApp.callServerTool({ name, arguments: args });
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}

function fmtTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function labels(locale: "en" | "ko") {
  return locale === "ko"
    ? {
        title: "Vault Mem 모니터",
        ok: "정상",
        warn: "주의",
        error: "오류",
        refresh: "새로고침",
        llm: "LLM 프로바이더",
        wiki: "위키 페이지",
        queue: "대기열",
        db: "검색 인덱스",
        events: "최근 이벤트",
        searchPlaceholder: "볼트 검색...",
        search: "검색",
        sync: "동기화",
        index: "인덱싱",
        lint: "린트",
        nightly: "야간 작업",
      }
    : {
        title: "Vault Mem Monitor",
        ok: "Healthy",
        warn: "Warning",
        error: "Error",
        refresh: "Refresh",
        llm: "LLM Provider",
        wiki: "Wiki Pages",
        queue: "Queue",
        db: "Search Index",
        events: "Recent Events",
        searchPlaceholder: "Search vault...",
        search: "Search",
        sync: "Sync",
        index: "Index",
        lint: "Lint",
        nightly: "Nightly",
      };
}

function render(status: MonitorStatus): void {
  const t = labels(status.locale);
  const badgeText = status.health === "ok" ? t.ok : status.health === "warn" ? t.warn : t.error;
  const mb = (status.searchDb.bytes / (1024 * 1024)).toFixed(2);
  const banner = status.runtime.lastError
    ? `<div class="banner ${status.jobLock.active ? "warn" : "error"}">
         ${escapeHtml(fmtTime(status.runtime.lastError.timestamp, status.locale))} ·
         <strong>${escapeHtml(status.runtime.lastError.job)}</strong>:
         ${escapeHtml(status.runtime.lastError.message)}
       </div>`
    : "";

  const actionNote = lastActionMessage
    ? `<div class="banner">${escapeHtml(lastActionMessage)}</div>`
    : "";

  root.innerHTML = `
    <div class="header">
      <div class="title">${escapeHtml(t.title)} <span class="badge ${status.health}">${escapeHtml(badgeText)}</span></div>
      <button id="btn-refresh">${escapeHtml(t.refresh)}</button>
    </div>
    ${banner}
    ${actionNote}
    <div class="actions">
      <button data-action="sync">${escapeHtml(t.sync)}</button>
      <button data-action="index">${escapeHtml(t.index)}</button>
      <button data-action="lint">${escapeHtml(t.lint)}</button>
      <button class="primary" data-action="nightly">${escapeHtml(t.nightly)}</button>
    </div>
    <div class="grid">
      <div class="card">
        <div class="label">${escapeHtml(t.llm)}</div>
        <div class="value">${status.llm.online ? "Online" : "Offline"}</div>
        <div class="sub mono">${escapeHtml(status.llm.provider)} · ${status.llm.modelReachable ? "model OK" : "model missing"}</div>
      </div>
      <div class="card">
        <div class="label">${escapeHtml(t.wiki)}</div>
        <div class="value">${status.vault.wikiTotal}</div>
        <div class="sub">superseded ${status.vault.superseded} · git ${escapeHtml(status.git.branch)} (${status.git.dirtyCount} dirty)</div>
      </div>
      <div class="card">
        <div class="label">${escapeHtml(t.queue)}</div>
        <div class="value">${status.vault.uncompiledCount} / ${status.vault.pendingTurns}</div>
        <div class="sub">uncompiled sources / pending turns</div>
      </div>
      <div class="card">
        <div class="label">${escapeHtml(t.db)}</div>
        <div class="value">${mb} MB</div>
        <div class="sub">${status.searchDb.pages} pages · ${status.searchDb.chunks} chunks (${status.searchDb.embeddedChunks} vec)</div>
      </div>
    </div>
    <div class="card" style="margin-bottom: 12px;">
      <form id="search-form" class="search-row">
        <input id="search-input" type="search" placeholder="${escapeHtml(t.searchPlaceholder)}" />
        <button type="submit">${escapeHtml(t.search)}</button>
      </form>
      ${searchMeta ? `<div class="sub">${escapeHtml(searchMeta)}</div>` : ""}
      <ul class="list">
        ${searchResults
          .map(
            (r) => `<li><strong>${escapeHtml(r.title)}</strong> <span class="mono">(${escapeHtml(r.rel)})</span> — ${escapeHtml(r.text.slice(0, 140))}</li>`,
          )
          .join("")}
      </ul>
    </div>
    <div class="card">
      <div class="label">${escapeHtml(t.events)}</div>
      <ul class="list">
        ${status.events
          .slice(0, 8)
          .map(
            (ev) => `<li>[${escapeHtml(ev.level)}] ${escapeHtml(fmtTime(ev.timestamp, status.locale))} <strong>${escapeHtml(ev.job)}</strong>: ${escapeHtml(ev.message)}</li>`,
          )
          .join("") || "<li>-</li>"}
      </ul>
    </div>
  `;

  document.getElementById("btn-refresh")?.addEventListener("click", () => {
    void refresh();
  });
  root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.action;
      if (action) void runAction(action);
    });
  });
  document.getElementById("search-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("search-input") as HTMLInputElement | null;
    if (input?.value.trim()) void runSearch(input.value.trim());
  });
}

async function fetchStatus(): Promise<MonitorStatus> {
  if (mcpAppMode) {
    return (await callMcpServerTool("app_get_status", {})) as unknown as MonitorStatus;
  }
  const res = await fetch("/api/status");
  return (await res.json()) as MonitorStatus;
}

async function refresh(): Promise<void> {
  await modeReady;
  try {
    const status = await fetchStatus();
    render(status);
  } catch (err) {
    root.textContent = `Failed to load monitor status: ${String(err)}`;
  }
}

async function runAction(action: string): Promise<void> {
  await modeReady;
  lastActionMessage = `Running ${action}...`;
  await refresh();
  if (mcpAppMode) {
    const result = (await callMcpServerTool("app_run_action", { action })) as {
      message?: string;
    };
    lastActionMessage = result.message || `${action} finished`;
    await refresh();
    return;
  }
  const res = await fetch("/api/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
  });
  const data = (await res.json()) as { message?: string };
  lastActionMessage = data.message || `${action} finished`;
  await refresh();
}

async function runSearch(query: string): Promise<void> {
  await modeReady;
  let data: {
    ok: boolean;
    error?: string;
    response?: { mode: string; results: Array<{ title: string; rel: string; score: number; text: string }> };
  };
  if (mcpAppMode) {
    data = (await callMcpServerTool("app_search", { query, k: 5 })) as typeof data;
  } else {
    const res = await fetch("/api/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, k: 5 }),
    });
    data = (await res.json()) as typeof data;
  }
  if (data.ok && data.response) {
    searchMeta = `${data.response.mode} · ${data.response.results.length} results`;
    searchResults = data.response.results;
  } else {
    searchMeta = data.error || "search failed";
    searchResults = [];
  }
  await refresh();
}

void refresh();

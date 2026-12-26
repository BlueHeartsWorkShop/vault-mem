import { App } from "@modelcontextprotocol/ext-apps";
import { createApiClient, UnauthorizedError } from "./auth.js";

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

const api = createApiClient(
  () => window.sessionStorage,
  (input, init) => fetch(input, init),
);
let tokenRejected = false;

// MCP App iframe mode support (v2.2.0 API)
let mcpApp: App | null = null;
let mcpAppMode = false; // true = running inside MCP App iframe, false = standalone loopback web server

async function detectMcpAppMode(): Promise<boolean> {
  if (window.parent !== window) {
    try {
      const app = new App({ name: "vault-mem-monitor", version: "0.1.3" });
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
        token: "API 토큰",
        tokenHelp: "이 서버는 토큰이 필요합니다 (VAULT_MEM_MONITOR_TOKEN).",
        tokenRejected: "토큰이 올바르지 않습니다.",
        connect: "연결",
        clearToken: "토큰 지우기",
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
        token: "API token",
        tokenHelp: "This server requires a token (VAULT_MEM_MONITOR_TOKEN).",
        tokenRejected: "That token was not accepted.",
        connect: "Connect",
        clearToken: "Clear token",
      };
}

// Shown when the server requires VAULT_MEM_MONITOR_TOKEN. The server locale is unknown here.
function renderTokenPrompt(): void {
  // Do not keep protected data around once access is lost.
  searchResults = [];
  searchMeta = "";
  lastActionMessage = "";
  // Leave a half-typed token alone.
  if (document.getElementById("token-form")) return;
  const t = labels(navigator.language.startsWith("ko") ? "ko" : "en");
  root.innerHTML = `
    <div class="header"><div class="title">${escapeHtml(t.title)}</div></div>
    ${tokenRejected ? `<div class="banner error">${escapeHtml(t.tokenRejected)}</div>` : ""}
    <div class="card">
      <div class="label">${escapeHtml(t.tokenHelp)}</div>
      <form id="token-form" class="search-row">
        <input id="token-input" type="password" autocomplete="off" required
          aria-label="${escapeHtml(t.token)}" placeholder="${escapeHtml(t.token)}" />
        <button type="submit" class="primary">${escapeHtml(t.connect)}</button>
      </form>
    </div>
  `;
  document.getElementById("token-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("token-input") as HTMLInputElement | null;
    const value = input?.value.trim();
    if (!value) return;
    api.setToken(value);
    tokenRejected = true; // Only shown if this token gets a 401.
    root.textContent = "";
    void refresh();
  });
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
      <div class="header-buttons">
        ${!mcpAppMode && api.getToken() ? `<button id="btn-clear-token">${escapeHtml(t.clearToken)}</button>` : ""}
        <button id="btn-refresh">${escapeHtml(t.refresh)}</button>
      </div>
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
  document.getElementById("btn-clear-token")?.addEventListener("click", () => {
    api.clearToken();
    tokenRejected = false;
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
  const res = await api.apiFetch("/api/status");
  return (await res.json()) as MonitorStatus;
}

async function refresh(): Promise<void> {
  await modeReady;
  try {
    const status = await fetchStatus();
    render(status);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      renderTokenPrompt();
      return;
    }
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
  let res: Response;
  try {
    res = await api.apiFetch("/api/action", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
  } catch (err) {
    if (err instanceof UnauthorizedError) return renderTokenPrompt();
    throw err;
  }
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
    try {
      const res = await api.apiFetch("/api/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, k: 5 }),
      });
      data = (await res.json()) as typeof data;
    } catch (err) {
      if (err instanceof UnauthorizedError) return renderTokenPrompt();
      throw err;
    }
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

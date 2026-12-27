import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { createApiClient, UnauthorizedError } from "./auth.js";

type Locale = "en" | "ko";

interface MonitorStatus {
  generatedAt: string;
  locale: Locale;
  vaultPath: string;
  health: "ok" | "warn" | "error";
  llm: { online: boolean; provider: string; modelReachable: boolean; url: string };
  embed: { online: boolean; provider: string; modelReachable: boolean } | null;
  models?: { llm: string; embed: string | null };
  scheduler: { backend: string; loaded: boolean; state: string };
  jobLock: { active: boolean; stale: boolean; command: string | null; pid: number | null; elapsedSec: number };
  runtime: {
    lastError: { timestamp: string; job: string; message: string } | null;
    schedule: {
      nightly: { day: string; tries: number; lastIso?: string | null };
      weekly: { day: string; tries: number; lastIso?: string | null };
    };
  };
  vault: {
    wikiTotal: number;
    superseded: number;
    categories?: Record<string, number>;
    rawTotal: number;
    uncompiledCount: number;
    uncompiledSample?: string[];
    pendingTurns: number;
  };
  searchDb: { bytes: number; pages: number; chunks: number; embeddedChunks: number; schemaVersion: number };
  git: {
    isRepo?: boolean;
    branch: string;
    dirtyCount: number;
    commits?: Array<{ hash: string; date?: string; subject: string }>;
  };
  events: Array<{ timestamp: string; level: string; job: string; message: string }>;
}

interface SearchHit {
  title?: string;
  heading?: string;
  rel: string;
  score?: number;
  similarity?: number | null;
  text: string;
}

interface SearchResult {
  mode: string;
  results: SearchHit[];
}

type ActionFeedback =
  | { action: string; phase: "running" }
  | { action: string; phase: "done"; message?: string }
  | { action: string; phase: "failed"; message: string };

type SearchFeedback =
  | { phase: "searching" }
  | { phase: "done"; result: SearchResult }
  | { phase: "failed"; message?: string };

const state: {
  status: MonitorStatus | null;
  statusError: string | null;
  actionFeedback: ActionFeedback | null;
  searchFeedback: SearchFeedback | null;
  hostLocale: string | undefined;
  loading: boolean;
  actionBusy: boolean;
  searchBusy: boolean;
  tab: "events" | "git";
  pollTimer: number | null;
  tokenRejected: boolean;
  mcpApp: App | null;
  mcpAppMode: boolean;
} = {
  status: null,
  statusError: null,
  actionFeedback: null,
  searchFeedback: null,
  hostLocale: undefined,
  loading: false,
  actionBusy: false,
  searchBusy: false,
  tab: "events",
  pollTimer: null,
  tokenRejected: false,
  mcpApp: null,
  mcpAppMode: false,
};

const localeKey = "vault-mem-monitor-locale";
let unsavedLocale: Locale | undefined;

function resolveLocale(): Locale {
  if (unsavedLocale) return unsavedLocale;
  try {
    const saved = window.localStorage.getItem(localeKey);
    if (saved === "en" || saved === "ko") return saved;
  } catch {
    // Sandboxed hosts may block localStorage.
  }
  if (state.hostLocale) return state.hostLocale.startsWith("ko") ? "ko" : "en";
  return state.status?.locale ?? (navigator.language.startsWith("ko") ? "ko" : "en");
}

const api = createApiClient(
  () => window.sessionStorage,
  (input, init) => fetch(input, init),
);

function byId<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const els = {
  brandTitle: byId<HTMLElement>("brand-title"),
  statusLine: byId<HTMLElement>("status-line"),
  llmBadge: byId<HTMLElement>("llm-badge"),
  schedBadge: byId<HTMLElement>("sched-badge"),
  clearTokenBtn: byId<HTMLButtonElement>("clear-token-btn"),
  refreshBtn: byId<HTMLButtonElement>("refresh-btn"),
  languageToggle: byId<HTMLElement>("language-toggle"),
  errorBox: byId<HTMLElement>("error-box"),
  tokenCard: byId<HTMLElement>("token-card"),
  tokenHeading: byId<HTMLElement>("token-heading"),
  tokenHelp: byId<HTMLElement>("token-help"),
  tokenRejected: byId<HTMLElement>("token-rejected"),
  tokenForm: byId<HTMLFormElement>("token-form"),
  tokenInput: byId<HTMLInputElement>("token-input"),
  tokenSubmit: byId<HTMLButtonElement>("token-submit"),
  dashboardBody: byId<HTMLElement>("dashboard-body"),
  secHealthTitle: byId<HTMLElement>("sec-health-title"),
  secActionsTitle: byId<HTMLElement>("sec-actions-title"),
  secActionsSub: byId<HTMLElement>("sec-actions-sub"),
  secVaultTitle: byId<HTMLElement>("sec-vault-title"),
  secSearchTitle: byId<HTMLElement>("sec-search-title"),
  secLogsTitle: byId<HTMLElement>("sec-logs-title"),
  btnSync: byId<HTMLButtonElement>("btn-sync"),
  btnIndex: byId<HTMLButtonElement>("btn-index"),
  btnLint: byId<HTMLButtonElement>("btn-lint"),
  btnNightly: byId<HTMLButtonElement>("btn-nightly"),
  banner: byId<HTMLElement>("health-banner"),
  lockBadge: byId<HTMLElement>("lock-badge"),
  lockBanner: byId<HTMLElement>("lock-banner"),
  lastErrorBanner: byId<HTMLElement>("last-error-banner"),
  modelChips: byId<HTMLElement>("model-chips"),
  schedChips: byId<HTMLElement>("sched-chips"),
  actionOut: byId<HTMLElement>("action-out"),
  gitMeta: byId<HTMLElement>("git-meta"),
  stPages: byId<HTMLElement>("st-pages"),
  stPagesLbl: byId<HTMLElement>("st-pages-lbl"),
  stUncompiled: byId<HTMLElement>("st-uncompiled"),
  stUncompiledLbl: byId<HTMLElement>("st-uncompiled-lbl"),
  stTurns: byId<HTMLElement>("st-turns"),
  stTurnsLbl: byId<HTMLElement>("st-turns-lbl"),
  stDb: byId<HTMLElement>("st-db"),
  stDbLbl: byId<HTMLElement>("st-db-lbl"),
  catBar: byId<HTMLElement>("cat-bar"),
  catLegend: byId<HTMLElement>("cat-legend"),
  uncompiledDetails: byId<HTMLDetailsElement>("uncompiled-details"),
  uncompiledSummary: byId<HTMLElement>("uncompiled-summary"),
  uncompiledList: byId<HTMLElement>("uncompiled-list"),
  searchForm: byId<HTMLFormElement>("search-form"),
  searchInput: byId<HTMLInputElement>("search-input"),
  searchBtn: byId<HTMLButtonElement>("search-btn"),
  searchMeta: byId<HTMLElement>("search-meta"),
  searchResults: byId<HTMLElement>("search-results"),
  tabEvents: byId<HTMLButtonElement>("tab-events"),
  tabGit: byId<HTMLButtonElement>("tab-git"),
  logList: byId<HTMLElement>("log-list"),
  logLoading: byId<HTMLElement>("log-loading"),
  footerNote: byId<HTMLElement>("footer-note"),
};

const languageButtons = els.languageToggle.querySelectorAll<HTMLButtonElement>("[data-lang]");

function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string | number | null,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function fmtClock(iso: string, locale: "en" | "ko"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function fmtShortTime(iso: string | null | undefined, locale: "en" | "ko"): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

function labels(locale: Locale) {
  if (locale === "ko") {
    return {
      title: "Vault Mem 모니터",
      language: "언어",
      connecting: "연결 중…",
      loading: "불러오는 중…",
      refresh: "새로고침",
      clearToken: "토큰 지우기",
      updated: "업데이트",
      autoRefresh: (sec: number) => `${sec}초 자동 갱신`,
      llmOnline: "LLM 온라인",
      llmOffline: "LLM 오프라인",
      scheduler: "스케줄러",
      schedLoaded: (b: string) => `${b} 활성`,
      schedUnloaded: (b: string) => `${b} 미등록`,
      secHealth: "파이프라인 & 헬스",
      secActions: "수동 작업 실행",
      secActionsSub: "화이트리스트 명령 · job.lock 중복 방지",
      secVault: "볼트 · 대기열 · 검색 인덱스",
      secSearch: "하이브리드 검색 테스트",
      secLogs: "활동 로그",
      sync: "sync (스냅샷)",
      index: "index (색인)",
      lint: "lint (점검)",
      nightly: "nightly (승격·컴파일)",
      nightlySchedule: "일간",
      weeklySchedule: "주간",
      job: "작업",
      idle: "대기 중",
      running: (cmd: string) => `실행 중 · ${cmd}`,
      staleLock: "오래된 락 감지",
      runningBanner: (cmd: string, pid: number | null, sec: number) =>
        `현재 작업 실행 중: ${cmd} (PID ${pid ?? "-"}, ${sec}초 경과)`,
      staleBanner: "종료된 프로세스의 job.lock이 남아 있습니다. 다음 작업 실행 시 자동 회수됩니다.",
      prevError: (ts: string, cmd: string, msg: string) =>
        `이전 실행 실패 (${ts ? `${ts} · ` : ""}현재 ${cmd} 복구 진행 중): ${msg}`,
      recentError: (ts: string, job: string, msg: string) =>
        `최근 오류${ts ? ` (${ts})` : ""} · ${job}: ${msg}`,
      pagesLbl: (sup: number) => `위키 페이지 (대체 ${sup})`,
      wikiPages: "위키 페이지",
      uncompiledLbl: "미컴파일 raw",
      turnsLbl: "미승격 세션 턴",
      uncompiledSummary: (total: number, shown: number) =>
        `미컴파일 자료 (${total}건 중 최근 ${shown}건)`,
      uncompiledSources: "미컴파일 자료",
      dbStats: (pages: number, chunks: number, vectors: number) =>
        `페이지 ${pages} · 문단 ${chunks} · 벡터 ${vectors}`,
      noGit: "Git 없음",
      gitMeta: (branch: string, dirty: number) => `Git ${branch} · 변경 ${dirty}건`,
      categories: { howto: "사용법", concepts: "개념", projects: "프로젝트", decisions: "결정", queries: "질문", other: "기타" },
      searchPlaceholder: "질문을 입력하세요 (예: 설정, 빌드, 결정 사항)",
      searchBtn: "검색",
      searchMethod: "BM25 + 벡터",
      searching: "검색 중…",
      searchHits: (mode: string, count: number) => {
        const name = mode === "hybrid" ? "하이브리드" : mode === "keyword" ? "키워드" : mode;
        return `${name} · 결과 ${count}건`;
      },
      searchFailed: "검색 실패",
      noResults: "일치하는 문단이 없습니다.",
      tabEvents: "이벤트",
      tabGit: "Git 커밋",
      noLogs: "기록이 없습니다.",
      logLevels: { info: "정보", warn: "경고", error: "오류" },
      footer: "로컬 볼트, search.db, 스케줄러 및 파이프라인 이벤트를 직접 집계합니다.",
      tokenHeading: "API 토큰",
      tokenHelp: "이 서버는 토큰이 필요합니다 (VAULT_MEM_MONITOR_TOKEN).",
      tokenRejected: "토큰이 올바르지 않습니다.",
      connect: "연결",
      runningAction: (a: string) => `${a} 실행 중…`,
      failed: "실패",
      done: "완료",
      statusError: "상태 조회 오류",
      ok: "정상",
      missing: "연결안됨",
      llmChip: "LLM",
      embedChip: "임베딩",
      disabled: "비활성",
    };
  }
  return {
    title: "Vault Mem Monitor",
    language: "Language",
    connecting: "Connecting…",
    loading: "Loading…",
    refresh: "Refresh",
    clearToken: "Clear token",
    updated: "Updated",
    autoRefresh: (sec: number) => `${sec}s auto-refresh`,
    llmOnline: "LLM Online",
    llmOffline: "LLM Offline",
    scheduler: "Scheduler",
    schedLoaded: (b: string) => `${b} active`,
    schedUnloaded: (b: string) => `${b} unloaded`,
    secHealth: "Pipeline & Health",
    secActions: "Manual Actions",
    secActionsSub: "Whitelisted commands · job.lock protected",
    secVault: "Vault · Queue · Search Index",
    secSearch: "Hybrid Search Tester",
    secLogs: "Activity Log",
    sync: "sync (snapshot)",
    index: "index (reindex)",
    lint: "lint (check)",
    nightly: "nightly (promote·compile)",
    nightlySchedule: "nightly",
    weeklySchedule: "weekly",
    job: "job",
    idle: "Idle",
    running: (cmd: string) => `Running · ${cmd}`,
    staleLock: "Stale lock",
    runningBanner: (cmd: string, pid: number | null, sec: number) =>
      `Job in progress: ${cmd} (PID ${pid ?? "-"}, ${sec}s elapsed)`,
    staleBanner: "Stale job.lock detected from an exited process. It will be reclaimed automatically.",
    prevError: (ts: string, cmd: string, msg: string) =>
      `Previous run failed (${ts ? `${ts} · ` : ""}recovering via ${cmd}): ${msg}`,
    recentError: (ts: string, job: string, msg: string) =>
      `Last error${ts ? ` (${ts})` : ""} · ${job}: ${msg}`,
    pagesLbl: (sup: number) => `Wiki pages (${sup} superseded)`,
    wikiPages: "Wiki Pages",
    uncompiledLbl: "Uncompiled raw",
    turnsLbl: "Pending turns",
    uncompiledSummary: (total: number, shown: number) =>
      `Uncompiled sources (${shown} of ${total})`,
    uncompiledSources: "Uncompiled sources",
    dbStats: (pages: number, chunks: number, vectors: number) =>
      `p:${pages} · c:${chunks} · vec:${vectors}`,
    noGit: "No Git repo",
    gitMeta: (branch: string, dirty: number) => `Git ${branch} · dirty ${dirty}`,
    categories: { howto: "howto", concepts: "concepts", projects: "projects", decisions: "decisions", queries: "queries", other: "other" },
    searchPlaceholder: "Ask a question (e.g. setup, build, architecture)...",
    searchBtn: "Search",
    searchMethod: "BM25 + Vector",
    searching: "Searching…",
    searchHits: (mode: string, count: number) => `${mode} · ${count} hits`,
    searchFailed: "Search failed",
    noResults: "No matching chunks found.",
    tabEvents: "Events",
    tabGit: "Git Commits",
    noLogs: "No entries yet.",
    logLevels: { info: "info", warn: "warn", error: "error" },
    footer: "Local vault, search.db, scheduler, and structured pipeline telemetry.",
    tokenHeading: "API Token",
    tokenHelp: "This server requires a token (VAULT_MEM_MONITOR_TOKEN).",
    tokenRejected: "That token was not accepted.",
    connect: "Connect",
    runningAction: (a: string) => `Running ${a}…`,
    failed: "failed",
    done: "done",
    statusError: "Status error",
    ok: "OK",
    missing: "missing",
    llmChip: "LLM",
    embedChip: "Embed",
    disabled: "disabled",
  };
}

type Labels = ReturnType<typeof labels>;

function applyHostContext(ctx: ReturnType<App["getHostContext"]> | null | undefined): void {
  const hostLocale = ctx?.locale;
  if (state.hostLocale !== hostLocale) {
    state.hostLocale = hostLocale;
    renderLocale();
  }
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
    document.documentElement.style.colorScheme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function updateActionButtons(): void {
  const lockActive = Boolean(state.status?.jobLock?.active);
  const disabled = state.actionBusy || lockActive;
  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
    btn.disabled = disabled;
  });
}

function renderLogs(locale = resolveLocale(), t = labels(locale)): void {
  if (!state.status) return;
  clear(els.logList);

  const items: Array<{ text: string; level: string }> =
    state.tab === "events"
      ? (state.status.events || []).map((ev) => ({
          text: `[${fmtShortTime(ev.timestamp, locale)}] [${t.logLevels[ev.level as keyof Labels["logLevels"]] ?? ev.level}] ${ev.job}: ${ev.message}`,
          level: ev.level === "error" ? "error" : ev.level === "warn" ? "warn" : "info",
        }))
      : (state.status.git?.commits || []).map((c) => ({
          text: `${c.hash}${c.date ? ` · ${fmtShortTime(c.date, locale)}` : ""} · ${c.subject}`,
          level: "info",
        }));

  if (!items.length) {
    els.logList.appendChild(el("li", "log-item", t.noLogs));
    return;
  }
  for (const item of items) {
    els.logList.appendChild(el("li", `log-item ${item.level}`, item.text));
  }
}

function showTokenPrompt(): void {
  state.statusError = null;
  els.tokenRejected.hidden = !state.tokenRejected;
  els.tokenCard.hidden = false;
  els.dashboardBody.hidden = true;
  els.errorBox.hidden = true;
  els.clearTokenBtn.hidden = true;
}

function render(status: MonitorStatus): void {
  state.status = status;
  state.statusError = null;
  els.tokenCard.hidden = true;
  els.dashboardBody.hidden = false;
  els.errorBox.hidden = true;

  els.clearTokenBtn.hidden = state.mcpAppMode || !api.getToken();
  renderLocale();
  updateActionButtons();
  schedulePoll(status.jobLock.active ? 5000 : 15000);
}

function renderLocale(): void {
  const locale = resolveLocale();
  const t = labels(locale);
  const localeChanged = document.documentElement.lang !== locale;

  document.documentElement.lang = locale;
  document.title = t.title;
  els.languageToggle.setAttribute("aria-label", t.language);
  languageButtons.forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.lang === locale));
  });
  els.brandTitle.textContent = t.title;
  els.refreshBtn.textContent = t.refresh;
  els.clearTokenBtn.textContent = t.clearToken;
  els.tokenHeading.textContent = t.tokenHeading;
  els.tokenHelp.textContent = t.tokenHelp;
  els.tokenSubmit.textContent = t.connect;
  els.tokenInput.placeholder = t.tokenHeading;
  els.tokenRejected.textContent = t.tokenRejected;

  els.secHealthTitle.textContent = t.secHealth;
  els.secActionsTitle.textContent = t.secActions;
  els.secActionsSub.textContent = t.secActionsSub;
  els.secVaultTitle.textContent = t.secVault;
  els.secSearchTitle.textContent = t.secSearch;
  els.secLogsTitle.textContent = t.secLogs;
  els.btnSync.textContent = t.sync;
  els.btnIndex.textContent = t.index;
  els.btnLint.textContent = t.lint;
  els.btnNightly.textContent = t.nightly;
  els.searchInput.placeholder = t.searchPlaceholder;
  els.searchBtn.textContent = t.searchBtn;
  els.tabEvents.textContent = t.tabEvents;
  els.tabGit.textContent = t.tabGit;
  els.footerNote.textContent = t.footer;

  if (state.status) {
    renderDashboard(state.status, locale, t);
  } else {
    els.statusLine.textContent = t.connecting;
    els.llmBadge.textContent = `${t.llmChip} —`;
    els.schedBadge.textContent = `${t.scheduler} —`;
    els.lockBadge.textContent = t.idle;
    els.gitMeta.textContent = "Git —";
    els.stPagesLbl.textContent = t.wikiPages;
    els.stUncompiledLbl.textContent = t.uncompiledLbl;
    els.stTurnsLbl.textContent = t.turnsLbl;
    els.uncompiledSummary.textContent = t.uncompiledSources;
    els.logLoading.textContent = t.loading;
  }
  if (state.statusError !== null) {
    els.errorBox.textContent = `${t.statusError}: ${state.statusError}`;
  }
  renderActionFeedback(t);
  if (localeChanged || !state.searchFeedback) renderSearchFeedback(t);
}

function renderDashboard(status: MonitorStatus, locale: Locale, t: Labels): void {
  const numFmt = new Intl.NumberFormat(locale === "ko" ? "ko-KR" : "en-US");
  const lock = status.jobLock;
  const v = status.vault;
  const db = status.searchDb;
  const g = status.git;

  els.statusLine.textContent = `${t.updated} ${fmtClock(status.generatedAt, locale)} · ${t.autoRefresh(lock.active ? 5 : 15)}`;
  els.llmBadge.textContent = status.llm.online ? t.llmOnline : t.llmOffline;
  els.llmBadge.className = `badge ${status.llm.online ? "ok" : "danger"}`;
  els.schedBadge.textContent = status.scheduler.loaded
    ? t.schedLoaded(status.scheduler.backend)
    : t.schedUnloaded(status.scheduler.backend);
  els.schedBadge.className = `badge ${status.scheduler.loaded ? "ok" : "warn"}`;

  els.banner.dataset.health = lock.active ? "running" : status.health;
  if (lock.active) {
    els.lockBadge.textContent = t.running(lock.command || t.job);
    els.lockBadge.className = "badge running";
    els.lockBanner.hidden = false;
    els.lockBanner.textContent = t.runningBanner(lock.command || t.job, lock.pid, lock.elapsedSec);
  } else if (lock.stale) {
    els.lockBadge.textContent = t.staleLock;
    els.lockBadge.className = "badge warn";
    els.lockBanner.hidden = false;
    els.lockBanner.textContent = t.staleBanner;
  } else {
    els.lockBadge.textContent = t.idle;
    els.lockBadge.className = "badge ok";
    els.lockBanner.hidden = true;
  }

  if (status.runtime.lastError) {
    const le = status.runtime.lastError;
    const ts = fmtShortTime(le.timestamp, locale);
    els.lastErrorBanner.hidden = false;
    if (lock.active) {
      els.lastErrorBanner.className = "alert warn";
      els.lastErrorBanner.textContent = t.prevError(ts, lock.command || t.job, le.message);
    } else {
      els.lastErrorBanner.className = "alert";
      els.lastErrorBanner.textContent = t.recentError(ts, le.job, le.message);
    }
  } else {
    els.lastErrorBanner.hidden = true;
  }

  clear(els.modelChips);
  const llmName = status.models?.llm || status.llm.provider;
  els.modelChips.appendChild(
    el(
      "span",
      `chip ${status.llm.online && status.llm.modelReachable ? "ok" : "danger"}`,
      `${t.llmChip} ${llmName}: ${status.llm.modelReachable ? t.ok : t.missing}`,
    ),
  );
  if (status.embed) {
    const embedName = status.models?.embed || status.embed.provider;
    els.modelChips.appendChild(
      el(
        "span",
        `chip ${status.embed.online && status.embed.modelReachable ? "ok" : "warn"}`,
        `${t.embedChip} ${embedName}: ${status.embed.modelReachable ? t.ok : t.missing}`,
      ),
    );
  } else {
    els.modelChips.appendChild(el("span", "chip", `${t.embedChip}: ${t.disabled}`));
  }

  clear(els.schedChips);
  const sc = status.runtime.schedule;
  els.schedChips.appendChild(
    el(
      "span",
      "chip",
      `${t.nightlySchedule}: ${sc.nightly.day || "-"} (${sc.nightly.tries}${sc.nightly.lastIso ? `, ${fmtShortTime(sc.nightly.lastIso, locale)}` : ""})`,
    ),
  );
  els.schedChips.appendChild(
    el(
      "span",
      "chip",
      `${t.weeklySchedule}: ${sc.weekly.day || "-"} (${sc.weekly.tries}${sc.weekly.lastIso ? `, ${fmtShortTime(sc.weekly.lastIso, locale)}` : ""})`,
    ),
  );

  els.stPages.textContent = numFmt.format(v.wikiTotal);
  els.stPagesLbl.textContent = t.pagesLbl(v.superseded);
  els.stUncompiled.textContent = numFmt.format(v.uncompiledCount);
  els.stUncompiled.className = `stat-val ${v.uncompiledCount > 0 ? "warn" : "ok"}`;
  els.stUncompiledLbl.textContent = t.uncompiledLbl;
  els.stTurns.textContent = numFmt.format(v.pendingTurns);
  els.stTurns.className = `stat-val ${v.pendingTurns > 20 ? "warn" : ""}`;
  els.stTurnsLbl.textContent = t.turnsLbl;
  els.stDb.textContent = `${(db.bytes / (1024 * 1024)).toFixed(1)} MB`;
  els.stDbLbl.textContent = t.dbStats(db.pages, db.chunks, db.embeddedChunks);

  els.gitMeta.textContent =
    g.isRepo === false
      ? t.noGit
      : t.gitMeta(g.branch, g.dirtyCount);

  const cats = v.categories || {};
  const catDefs = [
    { key: "howto", color: "var(--cat-howto)" },
    { key: "concepts", color: "var(--cat-concepts)" },
    { key: "projects", color: "var(--cat-projects)" },
    { key: "decisions", color: "var(--cat-decisions)" },
    { key: "queries", color: "var(--cat-queries)" },
    { key: "other", color: "var(--cat-other)" },
  ] as const;
  clear(els.catBar);
  clear(els.catLegend);
  const total = Math.max(1, v.wikiTotal);
  for (const c of catDefs) {
    const count = cats[c.key] || 0;
    if (count === 0 && (c.key === "queries" || c.key === "other")) continue;
    const seg = el("span");
    seg.style.width = `${(count / total) * 100}%`;
    seg.style.background = c.color;
    els.catBar.appendChild(seg);
    const leg = el("span");
    const dot = el("i", "dot");
    dot.style.background = c.color;
    leg.appendChild(dot);
    leg.appendChild(document.createTextNode(`${t.categories[c.key]} ${count}`));
    els.catLegend.appendChild(leg);
  }

  const sample = v.uncompiledSample || [];
  if (v.uncompiledCount > 0 && sample.length > 0) {
    els.uncompiledDetails.hidden = false;
    els.uncompiledSummary.textContent = t.uncompiledSummary(v.uncompiledCount, sample.length);
    clear(els.uncompiledList);
    for (const rel of sample) els.uncompiledList.appendChild(el("li", "", rel));
  } else {
    els.uncompiledDetails.hidden = true;
    els.uncompiledSummary.textContent = t.uncompiledSources;
  }

  renderLogs(locale, t);
}

function schedulePoll(ms: number): void {
  if (state.pollTimer != null) clearTimeout(state.pollTimer);
  state.pollTimer = window.setTimeout(() => {
    if (!document.hidden && !state.loading && !state.actionBusy) {
      void loadStatus();
    } else {
      schedulePoll(ms);
    }
  }, ms);
}

async function detectMcpAppMode(): Promise<boolean> {
  if (window.parent !== window) {
    try {
      const app = new App({ name: "Vault Mem Monitor", version: "0.2.2" }, {});
      // Register handlers BEFORE connect() so initial tool payloads & theme updates are never missed.
      app.onhostcontextchanged = () => applyHostContext(app.getHostContext());
      app.ontoolinput = () => {};
      app.ontoolresult = (result) => {
        const sc = result?.structuredContent as MonitorStatus | undefined;
        if (sc && sc.vault) {
          render(sc);
        }
      };
      const timeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("MCP App timeout")), 1500),
      );
      await Promise.race([app.connect(), timeout]);
      state.mcpApp = app;
      state.mcpAppMode = true;
      applyHostContext(app.getHostContext());
      return true;
    } catch {
      state.mcpApp = null;
      applyHostContext(undefined);
    }
  }
  state.mcpAppMode = false;
  return false;
}

renderLocale();
const modeReady = detectMcpAppMode();

async function callMcpServerTool(
  name: "app_get_status" | "app_run_action" | "app_search",
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  await modeReady;
  if (!state.mcpAppMode || !state.mcpApp) throw new Error("MCP App not available");
  const result = await state.mcpApp.callServerTool({ name, arguments: args });
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}

async function loadStatus(): Promise<void> {
  if (state.loading) return;
  state.loading = true;
  els.refreshBtn.disabled = true;
  try {
    await modeReady;
    let status: MonitorStatus;
    if (state.mcpAppMode) {
      status = (await callMcpServerTool("app_get_status", {})) as unknown as MonitorStatus;
    } else {
      const res = await api.apiFetch("/api/status");
      status = (await res.json()) as MonitorStatus;
    }
    if (!status || !status.vault) throw new Error("Empty status response");
    render(status);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      showTokenPrompt();
      return;
    }
    els.errorBox.hidden = false;
    state.statusError = err instanceof Error ? err.message : String(err);
    els.errorBox.textContent = `${labels(resolveLocale()).statusError}: ${state.statusError}`;
    schedulePoll(15000);
  } finally {
    state.loading = false;
    els.refreshBtn.disabled = false;
  }
}

function renderActionFeedback(t = labels(resolveLocale())): void {
  const feedback = state.actionFeedback;
  if (!feedback) return;
  const { action, phase } = feedback;
  els.actionOut.hidden = false;
  if (phase === "running") {
    els.actionOut.textContent = t.runningAction(action);
  } else if (phase === "done") {
    els.actionOut.textContent = `[${action}] ${feedback.message || t.done}`;
  } else {
    els.actionOut.textContent = `[${action}] ${t.failed}: ${feedback.message}`;
  }
}

async function runAction(action: string): Promise<void> {
  if (state.actionBusy) return;
  state.actionBusy = true;
  updateActionButtons();
  state.actionFeedback = { action, phase: "running" };
  renderActionFeedback();
  try {
    await modeReady;
    let data: { message?: string };
    if (state.mcpAppMode) {
      data = (await callMcpServerTool("app_run_action", { action })) as { message?: string };
    } else {
      const res = await api.apiFetch("/api/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      data = (await res.json()) as { message?: string };
    }
    state.actionFeedback = { action, phase: "done", message: data.message };
    renderActionFeedback();
    await loadStatus();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      showTokenPrompt();
      return;
    }
    state.actionFeedback = {
      action,
      phase: "failed",
      message: err instanceof Error ? err.message : String(err),
    };
    renderActionFeedback();
  } finally {
    state.actionBusy = false;
    updateActionButtons();
  }
}

function renderSearchFeedback(t = labels(resolveLocale())): void {
  const feedback = state.searchFeedback;
  clear(els.searchResults);
  if (!feedback) {
    els.searchMeta.textContent = t.searchMethod;
    return;
  }
  if (feedback.phase === "searching") {
    els.searchMeta.textContent = t.searching;
    return;
  }
  if (feedback.phase === "failed") {
    els.searchMeta.textContent = feedback.message
      ? `${t.searchFailed}: ${feedback.message}`
      : t.searchFailed;
    return;
  }

  const { mode, results } = feedback.result;
  els.searchMeta.textContent = t.searchHits(mode, results.length);
  if (!results.length) {
    els.searchResults.appendChild(el("div", "muted", t.noResults));
    return;
  }
  for (const r of results) {
    const card = el("div", "sr-item");
    const head = el("div", "sr-head");
    head.appendChild(
      el("span", "sr-title", `${r.title || r.rel}${r.heading ? ` > ${r.heading}` : ""}`),
    );
    const simText =
      r.similarity != null
        ? `${Math.round(r.similarity * 100)}%`
        : r.score != null
          ? r.score.toFixed(2)
          : "—";
    head.appendChild(el("span", "sr-sim", simText));
    card.appendChild(head);
    card.appendChild(el("div", "sr-path", r.rel || ""));
    card.appendChild(el("div", "sr-text", String(r.text || "").slice(0, 300)));
    els.searchResults.appendChild(card);
  }
}

async function runSearch(query: string): Promise<void> {
  const q = query.trim();
  if (state.searchBusy || !q) return;
  state.searchBusy = true;
  els.searchBtn.disabled = true;
  state.searchFeedback = { phase: "searching" };
  renderSearchFeedback();
  try {
    await modeReady;
    let data: {
      ok: boolean;
      error?: string;
      response?: SearchResult;
    };
    if (state.mcpAppMode) {
      data = (await callMcpServerTool("app_search", { query: q, k: 5 })) as typeof data;
    } else {
      const res = await api.apiFetch("/api/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: q, k: 5 }),
      });
      data = (await res.json()) as typeof data;
    }
    state.searchFeedback = data.ok && data.response
      ? { phase: "done", result: data.response }
      : { phase: "failed", message: data.error };
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      showTokenPrompt();
      return;
    }
    state.searchFeedback = { phase: "failed", message: err instanceof Error ? err.message : String(err) };
  } finally {
    renderSearchFeedback();
    state.searchBusy = false;
    els.searchBtn.disabled = false;
  }
}

languageButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const locale = btn.dataset.lang;
    if (locale !== "en" && locale !== "ko") return;
    try {
      window.localStorage.setItem(localeKey, locale);
      unsavedLocale = undefined;
    } catch {
      unsavedLocale = locale;
    }
    renderLocale();
  });
});

document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const action = btn.dataset.action;
    if (action) void runAction(action);
  });
});

document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    const next = tab.dataset.tab === "git" ? "git" : "events";
    state.tab = next;
    document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.classList.toggle("is-active", btn === tab);
    });
    renderLogs();
  });
});

els.refreshBtn.addEventListener("click", () => void loadStatus());

els.clearTokenBtn.addEventListener("click", () => {
  api.clearToken();
  state.tokenRejected = false;
  void loadStatus();
});

els.tokenForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const value = els.tokenInput.value.trim();
  if (!value) return;
  api.setToken(value);
  state.tokenRejected = true;
  els.tokenInput.value = "";
  void loadStatus();
});

els.searchForm.addEventListener("submit", (e) => {
  e.preventDefault();
  void runSearch(els.searchInput.value);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !state.loading && !state.actionBusy) {
    void loadStatus();
  }
});

void modeReady.then((isMcp) => {
  if (isMcp) {
    window.setTimeout(() => {
      if (!state.status && !state.loading) void loadStatus();
    }, 600);
  } else {
    void loadStatus();
  }
});

import { App, applyDocumentTheme, applyHostStyleVariables } from "@modelcontextprotocol/ext-apps";
import type {
  Locale, PendingReview, ProviderHealth, SearchResponse, VaultPageDetail, VaultPageSummary,
} from "@blueheartsworkshop/vault-mem-core";
import type { VaultMonitorStatus } from "../status.js";
import { createApiClient, UnauthorizedError } from "./auth.js";

const en = {
  title: "Vault Mem Console", sections: "Console sections", language: "Language",
  overview: "Overview", reviews: "Reviews", explorer: "Explorer", search: "Search", activity: "Activity",
  refresh: "Refresh", clearToken: "Clear token", tokenHeading: "Monitor access token",
  tokenHelp: "Enter the token configured for this local monitor.", tokenRejected: "The token was rejected.",
  connect: "Connect", loading: "Loading…", updated: "Updated", statusFailed: "Could not load status",
  pages: "Pages", superseded: "Superseded", pending: "Pending reviews", uncompiled: "Uncompiled",
  searchDb: "Search DB", health: "System health", healthy: "Healthy", degraded: "Degraded",
  attention: "Needs attention", online: "Online", offline: "Offline", modelMissing: "Model missing",
  llmChain: "LLM endpoints", primary: "Primary", fallback: "Fallback", cooldown: "Cooldown",
  embed: "Embed", disabled: "Disabled", scheduler: "Scheduler", scheduled: "Loaded", unscheduled: "Not loaded",
  lock: "Lock", staleLock: "Stale", idle: "Idle", running: "Running", lastError: "Last error",
  none: "None", distribution: "Pages by category", backlog: "Uncompiled backlog", rawSources: "Raw sources",
  pendingTurns: "Pending turns", noBacklog: "All sources are compiled.", backlogSample: "Show source paths",
  howto: "How-to", concepts: "Concepts", projects: "Projects", decisions: "Decisions", queries: "Queries", other: "Other",
  quickActions: "Quick actions", showOutput: "View output", sync: "Sync", index: "Index", lint: "Lint", nightly: "Nightly",
  reviewQueue: "Review queue", noReviews: "No pending reviews.", confidence: "Confidence",
  reviewsEmptyHint: "Supersede candidates appear here automatically when you compile in review mode.",
  openExplorer: "Open Explorer to supersede/restore manually",
  oldPage: "Old page", newPage: "New active page", unified: "Unified", split: "Split", diff: "Diff",
  diffMode: "Diff layout", noDiff: "No changes in this diff.", oldLine: "Old line", newLine: "New line",
  approve: "Approve & apply", dismiss: "Dismiss", approved: "Review approved and applied.", dismissed: "Review dismissed.",
  shortcuts: "j / k navigate · a approve · d dismiss", llm: "LLM", tags: "Tags", titleReason: "Title", vector: "Vector",
  vaultExplorer: "Vault Explorer", category: "Category", allCategories: "All categories", all: "All", active: "Active",
  status: "Status", filterPages: "Filter by title or path", noPages: "No pages match these filters.",
  selectPage: "Select a page to inspect its metadata and lineage.", replaces: "Replaces",
  replacedBy: "Replaced by", lineage: "Lineage", noLineage: "No linked revisions.", path: "Path", summary: "Summary",
  frontmatter: "Frontmatter", markdown: "Markdown preview", restore: "Restore", restored: "Page restored.",
  supersede: "Mark superseded", supersededToast: "Page marked superseded.", replacement: "Replacement page",
  chooseReplacement: "Choose an active page", noReplacement: "There are no other active pages.",
  searchInspector: "Search Inspector", query: "Search query", searchPlaceholder: "Ask a question or enter keywords",
  exclude: "Exclude superseded", resultLimit: "Result limit", weak: "Weak evidence — no strong match found in vault",
  noResults: "No results.", keyword: "Keyword", hybrid: "Hybrid", hits: "Keyword hits", similarity: "Best similarity",
  results: "Results", score: "Rank score", relativeScore: "Score relative to the top result", replacesBadge: "REPLACES",
  supersededBadge: "SUPERSEDED", pipeline: "Pipeline activity", noEvents: "No pipeline events yet.",
  ok: "OK", warn: "Warning", error: "Error", actionOutput: "Latest action output", noOutput: "No action run in this session.",
  failed: "Operation failed", done: "Complete", busy: "Busy",
  changeSummary: "What changed (Old → New)", oldLabel: "Old", newLabel: "New", sameSummary: "Same summary",
  sectionChanges: "Sections", tagChanges: "Tags", more: "more", chars: "chars",
  approveNote: "Approving only marks the old page frontmatter as superseded (body preserved, restorable in Explorer).",
  reset: "Reset", copy: "Copy", copied: "Copied to clipboard.", copyFailed: "Could not copy to clipboard.", close: "Close", formatted: "Formatted", raw: "Raw", searchHint: "Search with keywords or a question to combine keyword and semantic matches.", syncHint: "Sync source files.", indexHint: "Update the search index.", lintHint: "Check the vault for issues.", nightlyHint: "Run the nightly pipeline.", navigate: "navigate", approveShort: "approve", dismissShort: "dismiss",
  diffScope: "Diff source", documentDiff: "Document diff", frontmatterDiff: "Frontmatter patch",
};
type Label = keyof typeof en;

const ko: Record<Label, string> = {
  title: "Vault Mem Console", sections: "콘솔 탭", language: "언어",
  overview: "개요", reviews: "검토", explorer: "탐색기", search: "검색", activity: "활동",
  refresh: "새로고침", clearToken: "토큰 지우기", tokenHeading: "모니터 액세스 토큰",
  tokenHelp: "이 로컬 모니터에 설정한 토큰을 입력하세요.", tokenRejected: "토큰이 거부되었습니다.",
  connect: "연결", loading: "불러오는 중…", updated: "갱신", statusFailed: "상태를 불러오지 못했습니다",
  pages: "페이지", superseded: "대체됨", pending: "검토 대기", uncompiled: "미컴파일",
  searchDb: "검색 DB", health: "시스템 상태", healthy: "정상", degraded: "성능 저하",
  attention: "확인 필요", online: "온라인", offline: "오프라인", modelMissing: "모델 없음",
  llmChain: "LLM 엔드포인트", primary: "기본", fallback: "대체", cooldown: "재시도 대기",
  embed: "임베딩", disabled: "비활성", scheduler: "스케줄러", scheduled: "등록됨", unscheduled: "미등록",
  lock: "잠금", staleLock: "만료됨", idle: "대기", running: "실행 중", lastError: "최근 오류",
  none: "없음", distribution: "카테고리별 페이지", backlog: "미컴파일 대기열", rawSources: "원본",
  pendingTurns: "미승격 턴", noBacklog: "모든 원본을 컴파일했습니다.", backlogSample: "원본 경로 보기",
  howto: "사용법", concepts: "개념", projects: "프로젝트", decisions: "결정", queries: "질문", other: "기타",
  quickActions: "빠른 작업", showOutput: "출력 보기", sync: "동기화", index: "인덱싱", lint: "검사", nightly: "야간 작업",
  reviewQueue: "검토 대기열", noReviews: "대기 중인 검토가 없습니다.", confidence: "신뢰도",
  reviewsEmptyHint: "검토 모드로 컴파일하면 대체(supersede) 후보가 여기에 자동으로 표시됩니다.",
  openExplorer: "탐색기에서 수동으로 대체·복원하기",
  oldPage: "이전 페이지", newPage: "새 활성 페이지", unified: "통합", split: "분할", diff: "변경 비교",
  diffMode: "변경 비교 레이아웃", noDiff: "변경 사항이 없습니다.", oldLine: "이전 줄", newLine: "새 줄",
  approve: "승인 및 적용", dismiss: "기각", approved: "검토를 승인하고 적용했습니다.", dismissed: "검토를 기각했습니다.",
  shortcuts: "j / k 이동 · a 승인 · d 기각", llm: "LLM", tags: "태그", titleReason: "제목", vector: "벡터",
  vaultExplorer: "볼트 탐색기", category: "카테고리", allCategories: "모든 카테고리", all: "전체", active: "활성",
  status: "상태", filterPages: "제목 또는 경로로 찾기", noPages: "필터와 일치하는 페이지가 없습니다.",
  selectPage: "페이지를 선택하면 메타데이터와 대체 관계를 볼 수 있습니다.", replaces: "대체한 페이지",
  replacedBy: "대체한 새 페이지", lineage: "대체 관계", noLineage: "연결된 페이지가 없습니다.", path: "경로", summary: "요약",
  frontmatter: "프런트매터", markdown: "마크다운 미리보기", restore: "복원", restored: "페이지를 복원했습니다.",
  supersede: "대체됨으로 표시", supersededToast: "페이지를 대체됨으로 표시했습니다.", replacement: "대체 페이지",
  chooseReplacement: "활성 페이지 선택", noReplacement: "선택할 다른 활성 페이지가 없습니다.",
  searchInspector: "검색 검사기", query: "검색어", searchPlaceholder: "질문이나 키워드를 입력하세요",
  exclude: "대체된 페이지 제외", resultLimit: "최대 결과 수", weak: "근거가 약함 — 볼트에서 뚜렷한 일치를 찾지 못했습니다",
  noResults: "검색 결과가 없습니다.", keyword: "키워드", hybrid: "하이브리드", hits: "키워드 일치", similarity: "최고 유사도",
  results: "결과", score: "순위 점수", relativeScore: "최고 결과 대비 점수", replacesBadge: "대체",
  supersededBadge: "대체됨", pipeline: "파이프라인 활동", noEvents: "파이프라인 이벤트가 아직 없습니다.",
  ok: "정상", warn: "경고", error: "오류", actionOutput: "최근 작업 출력", noOutput: "이 세션에서 실행한 작업이 없습니다.",
  failed: "작업 실패", done: "완료", busy: "실행 중",
  changeSummary: "과거 vs 새 문서 차이점", oldLabel: "이전", newLabel: "신규", sameSummary: "요약 동일",
  sectionChanges: "섹션 변화", tagChanges: "태그 변화", more: "개 더", chars: "자",
  approveNote: "승인 시 이전 문서의 프론트매터만 superseded로 표시되며 본문은 유지됩니다 (탐색기에서 복원 가능).",
  reset: "초기화", copy: "복사", copied: "클립보드에 복사했습니다.", copyFailed: "클립보드에 복사하지 못했습니다.", close: "닫기", formatted: "읽기", raw: "원문", searchHint: "키워드나 질문을 입력하면 키워드와 의미 기반 검색을 함께 활용합니다.", syncHint: "원본 파일을 동기화합니다.", indexHint: "검색 인덱스를 갱신합니다.", lintHint: "볼트의 문제를 검사합니다.", nightlyHint: "야간 파이프라인을 실행합니다.", navigate: "이동", approveShort: "승인", dismissShort: "기각",
  diffScope: "비교 대상", documentDiff: "본문 비교", frontmatterDiff: "프론트매터 적용",
};

const tabNames = ["overview", "reviews", "explorer", "search", "activity"] as const;
type Tab = typeof tabNames[number];
type Loadable<T> = { value?: T; error?: string; loading?: boolean };
type QuickAction = "sync" | "index" | "lint" | "nightly";
type ActionResult = { ok: boolean; busy?: boolean; message: string };
type DiffMode = "unified" | "split";
type DiffScope = "content" | "frontmatter";

const state = {
  status: undefined as VaultMonitorStatus | undefined,
  statusError: "",
  statusLoading: false,
  tab: "overview" as Tab,
  reviews: {} as Loadable<PendingReview[]>,
  currentReview: "",
  diffModes: new Map<string, DiffMode>(),
  diffScopes: new Map<string, DiffScope>(),
  pages: {} as Loadable<VaultPageSummary[]>,
  page: {} as Loadable<VaultPageDetail>,
  currentPage: "",
  replacement: "",
  filter: "all",
  action: undefined as { name: QuickAction; result?: ActionResult } | undefined,
  search: {} as Loadable<SearchResponse>,
  query: "",
  mutating: false,
  authRequired: false,
  authVersion: 0,
  tokenRejected: false,
};

const api = createApiClient(() => window.sessionStorage, (input, init) => fetch(input, init));
const localeKey = "vault-mem-monitor-locale";
let hostLocale: string | undefined;
let chosenLocale: Locale | undefined;
try {
  const saved = localStorage.getItem(localeKey);
  if (saved === "ko" || saved === "en") chosenLocale = saved;
} catch {
  // Locale can still be selected for the current session.
}

function locale(): Locale {
  return chosenLocale ?? (hostLocale ? hostLocale.startsWith("ko") ? "ko" : "en" : undefined)
    ?? state.status?.locale ?? (navigator.language.startsWith("ko") ? "ko" : "en");
}

function tr(key: Label): string {
  return (locale() === "ko" ? ko : en)[key];
}

function isLabel(value: string): value is Label {
  return Object.hasOwn(en, value);
}

function labelCategory(category: string): string {
  return ["howto", "concepts", "projects", "decisions", "queries", "other"].includes(category) && isLabel(category)
    ? tr(category) : category;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text: string, click: () => void, className = "btn"): HTMLButtonElement {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", click);
  return node;
}

function chip(text: string, tone = ""): HTMLElement {
  return el("span", ("chip " + tone).trim(), text);
}

function empty(parent: HTMLElement, message: string, error = false): void {
  parent.replaceChildren(el("p", error ? "status-message warning" : "empty", message));
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale(), { dateStyle: "short", timeStyle: "medium" }).format(date);
}

function percent(value: number): string {
  return new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 1 }).format(value);
}

function isStale(status: string): boolean {
  return ["superseded", "deprecated"].includes(status.trim().toLowerCase());
}

let toastTimer: number | undefined;
function toast(message: string, error = false): void {
  const box = byId("toast");
  box.dataset.tone = error ? "error" : "ok";
  box.hidden = false;
  const close = button("×", () => { box.hidden = true; window.clearTimeout(toastTimer); }, "toast-close");
  close.ariaLabel = tr("close");
  box.replaceChildren(el("span", "", message), close);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { box.hidden = true; }, 6500);
}

function applyHostContext(ctx?: ReturnType<App["getHostContext"]>): void {
  if (ctx?.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.style.colorScheme = ctx.theme;
  }
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx?.locale !== hostLocale) {
    hostLocale = ctx?.locale;
    renderLocale();
  }
}

async function connectApp(): Promise<App | undefined> {
  if (window.parent === window) return undefined;
  const app = new App({ name: "Vault Mem Monitor", version: "0.6.1" }, {});
  let useResults = true;
  app.onhostcontextchanged = () => { if (useResults) applyHostContext(app.getHostContext()); };
  app.ontoolresult = (result) => {
    const status = result.structuredContent as unknown as VaultMonitorStatus | undefined;
    if (useResults && status?.vault) setStatus(status);
  };
  let timer: number | undefined;
  try {
    await Promise.race([
      app.connect(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("MCP App timeout")), 1500);
      }),
    ]);
    applyHostContext(app.getHostContext());
    return app;
  } catch {
    useResults = false;
    return undefined;
  } finally {
    window.clearTimeout(timer);
  }
}

function resetSession(): void {
  state.authVersion++;
  Object.assign(state, {
    status: undefined, statusError: "", reviews: {}, currentReview: "", pages: {}, page: {},
    currentPage: "", replacement: "", search: {}, query: "", action: undefined,
  });
  state.diffModes.clear();
  state.diffScopes.clear();
  byId<HTMLInputElement>("search-input").value = "";
  byId("toast").hidden = true;
  renderLocale();
}

function showTokenPrompt(): void {
  if (!state.authRequired) {
    state.authRequired = true;
    resetSession();
    byId("token-input").focus();
  }
}

class SessionChangedError extends Error {}

const modeReady = connectApp();
async function request<T>(
  tool: string, path: string, args: Record<string, unknown> = {}, post = false, allowFailure = false,
): Promise<T> {
  const version = state.authVersion;
  const app = await modeReady;
  let data: unknown;
  let failure: string | undefined;
  if (app) {
    const result = await app.callServerTool({ name: tool, arguments: args });
    data = result.structuredContent;
    if (result.isError) failure = result.content.find((item) => item.type === "text")?.text ?? tr("failed");
  } else {
    try {
      const response = await api.apiFetch(path, post ? {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(args),
      } : undefined);
      data = await response.json();
      if (!response.ok) failure = response.statusText || tr("failed");
    } catch (err) {
      if (version !== state.authVersion) throw new SessionChangedError();
      if (err instanceof UnauthorizedError) {
        showTokenPrompt();
        byId("token-rejected").hidden = !state.tokenRejected;
      }
      throw err;
    }
  }
  if (version !== state.authVersion) throw new SessionChangedError();
  if (failure && (!allowFailure || !data)) {
    throw new Error((data as { error?: string } | undefined)?.error ?? failure);
  }
  return data as T;
}

function canReport(err: unknown): boolean {
  return !(err instanceof UnauthorizedError || err instanceof SessionChangedError);
}

function panelTab(tab: Tab, focus = false): void {
  state.tab = tab;
  for (const name of tabNames) {
    const selected = name === tab;
    const control = byId<HTMLButtonElement>("tab-" + name);
    control.ariaSelected = String(selected);
    control.tabIndex = selected ? 0 : -1;
    byId("panel-" + name).hidden = !selected;
    if (selected && focus) {
      control.focus({ preventScroll: true });
      control.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  if (tab === "reviews" && !state.reviews.value) void loadReviews();
  if (tab === "explorer" && !state.pages.value) void loadPages();
}

function setStatus(status: VaultMonitorStatus): void {
  const previousLocale = locale();
  const previousCount = state.status?.pendingReviews;
  state.status = status;
  state.statusError = "";
  state.authRequired = false;
  state.tokenRejected = false;
  if (locale() !== previousLocale) renderLocale();
  else renderStatus();
  if (previousCount !== status.pendingReviews && state.reviews.value?.length !== status.pendingReviews) {
    if (state.tab === "reviews") void loadReviews();
    else state.reviews = {};
  }
}

async function loadStatus(): Promise<void> {
  if (state.statusLoading) return;
  state.statusLoading = true;
  byId<HTMLButtonElement>("refresh-btn").disabled = true;
  try {
    const status = await request<VaultMonitorStatus>("app_get_status", "/api/status");
    if (!status?.vault) throw new Error(tr("statusFailed"));
    setStatus(status);
  } catch (err) {
    if (canReport(err)) {
      state.statusError = describeError(err);
      renderStatus();
    }
  } finally {
    state.statusLoading = false;
    byId<HTMLButtonElement>("refresh-btn").disabled = false;
  }
}

function renderLocale(): void {
  document.documentElement.lang = locale();
  document.title = tr("title");
  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((node) => {
    node.textContent = tr(node.dataset.i18n as Label);
  });
  document.querySelectorAll<HTMLElement>("[data-label]").forEach((node) => {
    node.ariaLabel = tr(node.dataset.label as Label);
  });
  document.querySelectorAll<HTMLInputElement>("[data-placeholder]").forEach((node) => {
    node.placeholder = tr(node.dataset.placeholder as Label);
  });
  byId("language-toggle").ariaLabel = tr("language");
  document.querySelectorAll<HTMLElement>("[data-lang]").forEach((node) => {
    node.ariaPressed = String(node.dataset.lang === locale());
  });
  renderStatus();
  renderReviews();
  renderPages();
  renderDetail();
  renderSearch();
}

function renderStatus(): void {
  byId("dashboard-body").hidden = state.authRequired;
  byId("token-card").hidden = !state.authRequired;
  byId("token-rejected").hidden = !state.tokenRejected;
  byId("clear-token-btn").hidden = state.authRequired || !api.getToken();
  const error = byId("error-box");
  error.hidden = !state.statusError;
  error.textContent = state.statusError ? `${tr("statusFailed")} · ${state.statusError}` : "";
  byId("status-line").textContent = state.status
    ? `${tr("updated")} · ${formatTime(state.status.generatedAt)}`
    : state.authRequired || state.statusError ? "" : tr("loading");
  renderReviewCount();
  renderOverview();
  renderActivity();
}

function renderReviewCount(): void {
  const count = state.reviews.value ? state.reviews.value.length : (state.status?.pendingReviews ?? 0);
  const badge = byId("review-count");
  badge.hidden = count === 0;
  badge.textContent = String(count);
}

function providerChip(label: string, provider: ProviderHealth | null, model: string | null): HTMLElement {
  const key = !provider ? "disabled" : !provider.online ? "offline" : !provider.modelReachable ? "modelMissing" : "online";
  return chip([label, tr(key), model].filter(Boolean).join(" · "), key === "online" ? "active" : provider ? "error" : "");
}

const categoryColors = [
  "var(--cat-howto)",
  "var(--cat-concepts)",
  "var(--cat-projects)",
  "var(--cat-decisions)",
  "var(--cat-queries)",
  "var(--cat-other)",
];

function renderOverview(): void {
  const root = byId("overview-summary");
  root.replaceChildren();
  const status = state.status;
  Array.from(document.querySelectorAll<HTMLButtonElement>("[data-action]")).forEach((control) => {
    control.disabled = !status || !!status.jobLock.active || !!(state.action && !state.action.result);
  });
  if (!status) return;

  const db = status.searchDb;
  const metrics: [Label, string | number][] = [
    ["pages", status.vault.wikiTotal],
    ["superseded", status.supersededPages ?? status.vault.superseded],
    ["pending", status.pendingReviews ?? 0],
    ["uncompiled", status.vault.uncompiledCount],
    ["searchDb", db.exists ? `${(db.bytes / 1048576).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB` : "—"],
  ];
  const strip = el("div", "kpis");
  for (const [key, value] of metrics) {
    const tile = key === "pending" ? button("", () => panelTab("reviews", true), "card kpi")
      : key === "pages" || key === "superseded" ? button("", () => openFilteredExplorer(key === "pages" ? "all" : "stale"), "card kpi")
      : el("div", "card kpi");
    if (key === "pending" && Number(value) > 0) tile.classList.add("kpi-pending");
    tile.append(el("span", "", tr(key)), el("strong", "", value.toLocaleString(locale())));
    strip.append(tile);
  }

  const health = el("section", "card stack health");
  health.dataset.health = status.health;
  const healthTitle = el("div", "row space");
  const tone = { ok: "active", warn: "stale", error: "error" }[status.health];
  healthTitle.append(el("h2", "", tr("health")), chip(tr({ ok: "healthy", warn: "degraded", error: "attention" }[status.health] as Label), tone));
  const services = el("div", "service-grid");
  const service = (label: string, value: string, detail: string | null | undefined, tone: string) => {
    const item = el("div", "service-item");
    const dot = el("span", "status-dot " + tone);
    dot.ariaHidden = "true";
    const info = el("div", "service-info");
    const description = el("span", "service-detail", [value, detail].filter(Boolean).join(" · "));
    description.title = description.textContent ?? "";
    info.append(el("strong", "", label), description);
    item.append(dot, info); services.append(item);
  };
  const provider = (label: string, value: ProviderHealth | null, model: string | null) => {
    const key = !value ? "disabled" : !value.online ? "offline" : !value.modelReachable ? "modelMissing" : "online";
    service(label, tr(key), model, key === "online" ? "ok" : key === "modelMissing" ? "warn" : value ? "error" : "");
  };
  const lock = status.jobLock;
  const lockLabel = lock.active ? "running" : lock.stale ? "staleLock" : "idle";
  const lastError = status.runtime.lastError;
  provider(tr("llm"), status.llm, status.models.llm);
  provider(tr("embed"), status.embed, status.models.embed);
  service(tr("scheduler"), tr(status.scheduler.loaded ? "scheduled" : "unscheduled"), status.scheduler.backend, status.scheduler.loaded ? "ok" : "");
  service(tr("lock"), tr(lockLabel), lock.active ? lock.command : "", lock.stale ? "warn" : "");
  service(tr("lastError"), lastError ? lastError.job : tr("none"), "", lastError ? "error" : "ok");
  health.append(healthTitle, services);
  const chain = status.llm.chain;
  if (chain && chain.length > 1) {
    const nodes = el("div", "row");
    nodes.setAttribute("role", "group");
    nodes.setAttribute("aria-label", tr("llmChain"));
    for (const node of chain) {
      const key = node.online && !node.modelReachable ? "modelMissing"
        : node.onCooldown ? "cooldown" : node.online ? "online" : "offline";
      const label = node.id === node.role ? tr(node.role) : `${node.id} (${tr(node.role)})`;
      const tone = key === "online" ? "active" : key === "offline" ? "error" : "stale";
      nodes.append(chip(`${label} · ${tr(key)}`, tone));
    }
    health.append(nodes);
  }
  if (lastError) health.append(el("p", "status-message warning", `${formatTime(lastError.timestamp)} · ${lastError.message}`));

  const grid = el("div", "stack overview-grid");
  const categories = el("section", "card stack");
  const bar = el("div", "category-bar");
  bar.ariaHidden = "true";
  const legend = el("div", "row");
  Object.entries(status.vault.categories).forEach(([category, count], i) => {
    const color = categoryColors[i % categoryColors.length];
    if (count > 0) {
      const segment = el("span");
      segment.style.flexGrow = String(count);
      segment.style.background = color;
      bar.append(segment);
    }
    const item = button(`${labelCategory(category)} ${count}`, () => openFilteredExplorer("all", category), "chip cat-chip");
    const swatch = el("i", "swatch");
    swatch.style.background = color;
    item.prepend(swatch);
    legend.append(item);
  });
  categories.append(el("h2", "", tr("distribution")), bar, legend);
  const backlog = el("section", "card stack");
  const backlogTitle = el("div", "row space");
  backlogTitle.append(el("h2", "", tr("backlog")), chip(String(status.vault.uncompiledCount), status.vault.uncompiledCount ? "stale" : "active"));
  backlog.append(backlogTitle, el("p", "muted small",
    `${tr("rawSources")} ${status.vault.rawTotal} · ${tr("pendingTurns")} ${status.vault.pendingTurns}`));
  if (status.vault.uncompiledSample.length) {
    const details = el("details");
    details.open = byId<HTMLDetailsElement>("backlog-details")?.open ?? false;
    details.id = "backlog-details";
    const list = el("ul", "backlog-list mono small");
    status.vault.uncompiledSample.forEach((rel) => list.append(el("li", "", rel)));
    details.append(el("summary", "", tr("backlogSample")), list);
    backlog.append(details);
  } else if (!status.vault.uncompiledCount) {
    backlog.append(el("p", "muted", tr("noBacklog")));
  }
  grid.append(categories, backlog);
  root.append(strip, health, grid);
}

function renderActivity(): void {
  const events = state.status?.recentEvents ?? state.status?.events ?? [];
  const root = byId("event-list");
  if (!events.length) empty(root, tr(state.status ? "noEvents" : "loading"));
  else {
    const timeline = el("ol", "timeline stack");
    for (const event of events) {
      const entry = el("li", "stack timeline-item");
      entry.dataset.level = event.level;
      const row = el("div", "row");
      const timestamp = el("time", "small muted mono", formatTime(event.timestamp));
      timestamp.dateTime = event.timestamp;
      const level = event.level === "info" ? "ok" : event.level;
      row.append(timestamp, chip(isLabel(event.job) ? tr(event.job) : event.job),
        chip(tr(level), level === "ok" ? "active" : level === "warn" ? "stale" : "error"));
      entry.append(row, el("p", "wrap", event.message));
      timeline.append(entry);
    }
    root.replaceChildren(timeline);
  }

  const action = state.action;
  byId("action-out").textContent = !action ? tr("noOutput")
    : `$ ${tr(action.name)}\n${!action.result ? tr("running")
      : `${tr(action.result.ok ? "done" : action.result.busy ? "busy" : "error")} · ${action.result.message}`}`;
}

async function runAction(name: QuickAction): Promise<void> {
  if (state.action && !state.action.result) return;
  const action: typeof state.action = { name };
  state.action = action;
  renderOverview();
  renderActivity();
  try {
    const result = await request<ActionResult>("app_run_action", "/api/action", { action: name }, true, true);
    action.result = result;
    toast(result.message || tr(result.ok ? "done" : "failed"), !result.ok);
  } catch (err) {
    if (canReport(err)) {
      action.result = { ok: false, message: describeError(err) };
      toast(action.result.message, true);
    }
  } finally {
    renderOverview();
    renderActivity();
    if (!state.authRequired) void loadStatus();
  }
}

// Only the newest request of each kind may write its response into state.
const latest = { reviews: 0, pages: 0, page: 0, search: 0 };

// --- Reviews ---

type DiffKind = "context" | "add" | "remove" | "meta";
type DiffRow = { kind: DiffKind; text: string; oldNo?: number; newNo?: number };

const reasonLabels = { llm: "llm", tags: "tags", title: "titleReason", vector: "vector" } as const;

async function loadReviews(): Promise<void> {
  const seq = ++latest.reviews;
  state.reviews = { value: state.reviews.value, loading: true };
  renderReviews();
  try {
    const data = await request<{ reviews: PendingReview[] }>("vault_reviews", "/api/reviews");
    if (seq !== latest.reviews) return;
    state.reviews = { value: data.reviews };
  } catch (err) {
    if (seq !== latest.reviews || !canReport(err)) return;
    state.reviews = { value: state.reviews.value, error: describeError(err) };
  }
  renderReviewCount();
  renderReviews();
}

function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  const lines = diff.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: "meta", text: line });
    } else if (!inHunk || line.startsWith("\\")) {
      rows.push({ kind: "meta", text: line });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", text: line.slice(1), newNo: newNo++ });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "remove", text: line.slice(1), oldNo: oldNo++ });
    } else {
      rows.push({ kind: "context", text: line.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  return rows;
}

const diffSign: Record<DiffKind, string> = { context: " ", add: "+", remove: "-", meta: "" };

function diffCell(row: DiffRow | undefined, numbers: (number | undefined)[]): HTMLElement {
  const tone = row && row.kind !== "context" ? row.kind : "";
  const cell = el("div", ("diff-cell " + tone).trim());
  if (!row) return cell;
  if (row.kind !== "meta") {
    numbers.forEach((value) => cell.append(el("span", "diff-number", value === undefined ? "" : String(value))));
  }
  cell.append(el("span", "diff-text", row.kind === "meta" ? row.text : `${diffSign[row.kind]} ${row.text}`));
  return cell;
}

function diffRow(...cells: HTMLElement[]): HTMLElement {
  const row = el("div", "diff-row");
  row.append(...cells);
  return row;
}

function renderDiff(diff: string, mode: DiffMode): HTMLElement {
  if (!diff) return el("p", "empty", tr("noDiff"));
  const box = el("div", mode === "split" ? "diff split" : "diff");
  box.tabIndex = 0;
  box.ariaLabel = tr("diff");
  const rows = parseDiff(diff);
  if (mode === "unified") {
    rows.forEach((row) => box.append(diffRow(diffCell(row, [row.oldNo, row.newNo]))));
    return box;
  }

  let removed: DiffRow[] = [];
  let added: DiffRow[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      box.append(diffRow(diffCell(removed[i], [removed[i]?.oldNo]), diffCell(added[i], [added[i]?.newNo])));
    }
    removed = [];
    added = [];
  };
  for (const row of rows) {
    if (row.kind === "remove") removed.push(row);
    else if (row.kind === "add") added.push(row);
    else {
      flush();
      box.append(row.kind === "meta"
        ? diffRow(diffCell(row, []))
        : diffRow(diffCell(row, [row.oldNo]), diffCell(row, [row.newNo])));
    }
  }
  flush();
  return box;
}

function pageLink(rel: string, text = rel): HTMLButtonElement {
  return button(text, () => openInExplorer(rel), "link");
}

function compareItem(
  side: "old" | "new", rel: string, title: string, summary: string, tags: string[], excerpt: string,
): HTMLElement {
  const item = el("div", "compare-item " + side);
  const meta = el("div", "row");
  tags.forEach((tag) => meta.append(chip(tag)));
  item.append(
    el("span", "small muted", tr(side === "old" ? "oldPage" : "newPage")),
    el("h4", "wrap", title),
    pageLink(rel),
    el("p", "wrap", summary),
    meta,
    el("p", "excerpt small muted wrap", excerpt),
  );
  return item;
}

function segmented<T extends string>(
  label: string, options: readonly (readonly [T, string])[], selected: T, select: (value: T) => void,
): HTMLElement {
  const group = el("div", "seg");
  group.role = "group";
  group.ariaLabel = label;
  for (const [value, text] of options) {
    const control = button(text, () => {
      select(value);
      Array.from(group.children).forEach((child) => { child.ariaPressed = String(child === control); });
    }, "");
    control.ariaPressed = String(value === selected);
    group.append(control);
  }
  return group;
}

function diffSection(review: PendingReview): HTMLElement {
  const section = el("div", "stack");
  const head = el("div", "row space");
  const controls = el("div", "row");
  let mode: DiffMode = state.diffModes.get(review.id) ?? "unified";
  let scope: DiffScope = review.contentDiff ? state.diffScopes.get(review.id) ?? "content" : "frontmatter";
  const render = () => renderDiff(scope === "content" ? review.contentDiff ?? "" : review.diff, mode);
  let view = render();
  const refresh = () => {
    const next = render();
    view.replaceWith(next);
    view = next;
  };
  if (review.contentDiff) {
    controls.append(segmented<DiffScope>(
      tr("diffScope"), [["content", tr("documentDiff")], ["frontmatter", tr("frontmatterDiff")]], scope,
      (value) => {
        scope = value;
        state.diffScopes.set(review.id, value);
        refresh();
      },
    ));
  }
  controls.append(segmented<DiffMode>(
    tr("diffMode"), [["unified", tr("unified")], ["split", tr("split")]], mode,
    (value) => {
      mode = value;
      state.diffModes.set(review.id, value);
      refresh();
    },
  ));
  head.append(el("h4", "", tr("diff")), controls);
  section.append(head, view);
  return section;
}

function summaryRow(label: string, body: HTMLElement): HTMLElement {
  const row = el("div", "summary-row");
  row.append(el("div", "summary-label", label), body);
  return row;
}

function changeChips(groups: [string, string, string[]][], limit = Infinity): HTMLElement {
  const box = el("div", "summary-chips");
  for (const [sign, tone, values] of groups) {
    values.slice(0, limit).forEach((value) => box.append(chip(`${sign} ${value}`, tone)));
    const hidden = values.length - limit;
    if (hidden > 0) box.append(chip(`+${hidden}${locale() === "ko" ? "" : " "}${tr("more")}`, tone));
  }
  return box;
}

function tagChanges(review: PendingReview): { added: string[]; removed: string[]; shared: string[] } {
  const { comparison, oldTags, newTags } = review;
  if (comparison) return { added: comparison.addedTags, removed: comparison.removedTags, shared: comparison.sharedTags };
  const has = (tags: string[], tag: string) => tags.some((other) => other.toLowerCase() === tag.toLowerCase());
  return {
    added: newTags.filter((tag) => !has(oldTags, tag)),
    removed: oldTags.filter((tag) => !has(newTags, tag)),
    shared: newTags.filter((tag) => has(oldTags, tag)),
  };
}

function reviewSummarySection(review: PendingReview): HTMLElement {
  const box = el("div", "review-summary");
  const grid = el("div", "summary-grid");
  const comparison = review.comparison;

  const summaries = el("div", "summary-compare");
  if (review.oldSummary === review.newSummary) {
    summaries.append(el("div", "muted", tr("sameSummary")));
  } else {
    for (const [label, tone, text] of [["oldLabel", "remove", review.oldSummary], ["newLabel", "add", review.newSummary]] as const) {
      const line = el("div", "summary-line");
      line.append(chip(tr(label), tone), el("span", "", text || tr("none")));
      summaries.append(line);
    }
  }
  grid.append(summaryRow(tr("summary"), summaries));

  if (comparison && (comparison.addedHeadings.length || comparison.removedHeadings.length)) {
    grid.append(summaryRow(tr("sectionChanges"), changeChips(
      [["+", "add", comparison.addedHeadings], ["-", "remove", comparison.removedHeadings]], 6,
    )));
  }

  const tags = tagChanges(review);
  if (tags.added.length || tags.removed.length || tags.shared.length) {
    grid.append(summaryRow(tr("tagChanges"), changeChips(
      [["+", "add", tags.added], ["-", "remove", tags.removed], ["=", "", tags.shared]],
    )));
  }

  if (comparison) {
    const { oldCategory, newCategory, oldChars, newChars, oldUpdated, newUpdated } = comparison;
    const number = (value: number) => value.toLocaleString(locale());
    const unit = locale() === "ko" ? tr("chars") : ` ${tr("chars")}`;
    const delta = newChars - oldChars;
    const metrics = el("div", "summary-chips");
    metrics.append(
      chip(oldCategory === newCategory ? labelCategory(newCategory) : `${labelCategory(oldCategory)} → ${labelCategory(newCategory)}`),
      chip(`${number(oldChars)}${unit} → ${number(newChars)}${unit} (${delta > 0 ? "+" : ""}${number(delta)}${locale() === "ko" ? unit : ""})`),
    );
    if (oldUpdated || newUpdated) {
      metrics.append(chip(`${tr("updated")} ${oldUpdated || tr("none")} → ${newUpdated || tr("none")}`));
    }
    grid.append(metrics);
  }

  box.append(el("div", "review-summary-title", tr("changeSummary")), grid, el("div", "summary-footnote", tr("approveNote")));
  return box;
}

function reviewCard(review: PendingReview): HTMLElement {
  const card = el("article", "card stack review-card");
  card.dataset.id = review.id;
  card.dataset.current = String(review.id === state.currentReview);
  card.addEventListener("click", () => selectReview(review.id));
  card.addEventListener("focusin", () => selectReview(review.id));

  const head = el("div", "row space");
  head.append(el("h3", "wrap", `${review.oldTitle} → ${review.newTitle}`),
    chip(`${tr("confidence")} ${percent(review.confidence)}`, "active"));
  const meter = el("progress", "confidence");
  meter.max = 1;
  meter.value = review.confidence;
  meter.ariaLabel = tr("confidence");

  const reasons = el("div", "row");
  review.reasons.forEach((reason) => {
    const score = reason.score === undefined ? "" : percent(reason.score);
    reasons.append(chip([tr(reasonLabels[reason.kind]), reason.detail, score].filter(Boolean).join(" · ")));
  });

  const compare = el("div", "compare");
  compare.append(
    compareItem("old", review.oldRel, review.oldTitle, review.oldSummary, review.oldTags, review.oldExcerpt),
    compareItem("new", review.newRel, review.newTitle, review.newSummary, review.newTags, review.newExcerpt),
  );

  const actions = el("div", "row review-actions");
  const approve = button(tr("approve"), () => void decideReview("approve", review.id), "btn primary");
  const dismiss = button(tr("dismiss"), () => void decideReview("dismiss", review.id));
  approve.disabled = dismiss.disabled = state.mutating;
  actions.append(approve, dismiss, el("span", "muted small", tr("approveNote")));

  card.append(head, meter, reasons, compare, reviewSummarySection(review), diffSection(review), actions);
  return card;
}

function renderReviews(): void {
  const root = byId("review-list");
  const { value, error } = state.reviews;
  const shortcuts = byId("review-shortcuts");
  shortcuts.hidden = !value?.length;
  shortcuts.replaceChildren();
  if (value?.length) {
    for (const [key, label] of [["j / k", "navigate"], ["a", "approveShort"], ["d", "dismissShort"]] as const) {
      shortcuts.append(el("kbd", "", key), document.createTextNode(" " + tr(label) + " "));
    }
  }
  if (!value) {
    empty(root, error ?? tr("loading"), !!error);
    return;
  }
  if (!value.some((review) => review.id === state.currentReview)) state.currentReview = value[0]?.id ?? "";
  const nodes: HTMLElement[] = value.map(reviewCard);
  if (!nodes.length && !error) {
    nodes.push(state.reviews.loading ? el("p", "empty", tr("loading")) : emptyReviewsCard());
  }
  if (error) nodes.unshift(el("p", "status-message warning", error));
  root.replaceChildren(...nodes);
}

function emptyReviewsCard(): HTMLElement {
  const card = el("div", "card stack empty-state");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("class", "check-svg");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M5 12l4 4L19 6");
  path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "2");
  svg.append(path);
  card.append(svg, el("h3", "", tr("noReviews")), el("p", "muted", tr("reviewsEmptyHint")),
    button(tr("openExplorer"), () => panelTab("explorer", true), "btn primary"));
  return card;
}

function selectReview(id: string, reveal = false): void {
  state.currentReview = id;
  byId("review-list").querySelectorAll<HTMLElement>(".review-card").forEach((card) => {
    const current = card.dataset.id === id;
    card.dataset.current = String(current);
    if (current && reveal) card.scrollIntoView({ block: "nearest" });
  });
}

function stepReview(offset: number): void {
  const list = state.reviews.value;
  if (!list?.length) return;
  const index = list.findIndex((review) => review.id === state.currentReview);
  const next = list[Math.max(0, Math.min(list.length - 1, index + offset))];
  selectReview(next.id, true);
}

async function decideReview(action: "approve" | "dismiss", id: string): Promise<void> {
  if (state.mutating || !id) return;
  state.mutating = true;
  renderReviews();
  renderDetail();
  try {
    await request("vault_review_decide", "/api/reviews/" + action, { action, id }, true);
    toast(tr(action === "approve" ? "approved" : "dismissed"));
    const list = state.reviews.value ?? [];
    const index = list.findIndex((review) => review.id === id);
    const remaining = list.filter((review) => review.id !== id);
    state.currentReview = remaining[Math.min(index, remaining.length - 1)]?.id ?? "";
    state.reviews = { value: remaining };
    state.diffModes.delete(id);
    state.diffScopes.delete(id);
  } catch (err) {
    if (canReport(err)) toast(describeError(err), true);
  } finally {
    state.mutating = false;
    renderReviews();
    renderDetail();
    if (!state.authRequired) {
      void loadReviews();
      if (action === "approve") refreshPages();
      void loadStatus();
    }
  }
}

// --- Vault Explorer ---

async function loadPages(): Promise<void> {
  const seq = ++latest.pages;
  state.pages = { value: state.pages.value, loading: true };
  renderPages();
  try {
    const data = await request<{ pages: VaultPageSummary[] }>("vault_pages", "/api/pages");
    if (seq !== latest.pages) return;
    state.pages = { value: data.pages };
  } catch (err) {
    if (seq !== latest.pages || !canReport(err)) return;
    state.pages = { value: state.pages.value, error: describeError(err) };
  }
  renderPages();
  renderDetail();
}

async function loadPageDetail(rel: string): Promise<void> {
  const seq = ++latest.page;
  if (rel !== state.currentPage) state.replacement = "";
  state.currentPage = rel;
  state.page = { value: state.page.value?.rel === rel ? state.page.value : undefined, loading: true };
  renderPages();
  renderDetail();
  try {
    const data = await request<{ page: VaultPageDetail }>(
      "vault_pages", "/api/page?rel=" + encodeURIComponent(rel), { rel },
    );
    if (seq !== latest.page) return;
    state.page = { value: data.page };
  } catch (err) {
    if (seq !== latest.page || !canReport(err)) return;
    state.page = { error: describeError(err) };
  }
  renderDetail();
  const detail = byId("page-detail");
  const rect = detail.getBoundingClientRect();
  if (window.innerWidth <= 640 && (rect.top >= window.innerHeight || rect.bottom <= 0)) {
    detail.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
}

function refreshPages(): void {
  if (state.pages.value || state.tab === "explorer") void loadPages();
  if (state.currentPage) void loadPageDetail(state.currentPage);
}

function openInExplorer(rel: string): void {
  panelTab("explorer", true);
  void loadPageDetail(rel);
}

function openFilteredExplorer(filter: string, category = ""): void {
  byId<HTMLInputElement>("page-filter").value = "";
  state.filter = filter;
  document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((control) => { control.ariaPressed = String(control.dataset.filter === filter); });
  const select = byId<HTMLSelectElement>("category-filter");
  if (category && !Array.from(select.options).some((option) => option.value === category)) select.add(new Option(labelCategory(category), category));
  select.value = category;
  panelTab("explorer", true);
  renderPages();
}

function visiblePages(): VaultPageSummary[] {
  const needle = byId<HTMLInputElement>("page-filter").value.trim().toLowerCase();
  const category = byId<HTMLSelectElement>("category-filter").value;
  return (state.pages.value ?? []).filter((page) =>
    (state.filter === "all" || (state.filter === "stale") === isStale(page.status))
    && (!category || page.category === category)
    && (!needle || `${page.title}\n${page.rel}`.toLowerCase().includes(needle)));
}

function renderCategoryFilter(): void {
  const select = byId<HTMLSelectElement>("category-filter");
  const selected = select.value;
  const categories = new Set((state.pages.value ?? []).map((page) => page.category));
  if (selected) categories.add(selected);
  select.replaceChildren(
    new Option(tr("allCategories"), ""),
    ...Array.from(categories).sort().map((category) => new Option(labelCategory(category), category)),
  );
  select.value = selected;
}

function statusChip(status: string): HTMLElement {
  return isStale(status) ? chip(tr("superseded"), "stale") : chip(status === "active" ? tr("active") : status, "active");
}

function renderPages(): void {
  renderCategoryFilter();
  const root = byId("page-list");
  const { value, error } = state.pages;
  if (!value) {
    empty(root, error ?? tr("loading"), !!error);
    return;
  }
  const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.rel : undefined;
  let refocus: HTMLElement | undefined;
  const visible = visiblePages();
  const filtered = !!byId<HTMLInputElement>("page-filter").value || !!byId<HTMLSelectElement>("category-filter").value || state.filter !== "all";
  const counter = byId("page-counter");
  counter.replaceChildren(el("span", "muted small", filtered ? `${visible.length} / ${value.length}` : `${tr("pages")} ${value.length}`));
  if (filtered) counter.append(button(tr("reset"), () => openFilteredExplorer("all"), "btn"));
  const nodes: HTMLElement[] = visible.map((page) => {
    const choice = button("", () => void loadPageDetail(page.rel), "page-choice");
    choice.dataset.rel = page.rel;
    if (page.rel === state.currentPage) choice.ariaCurrent = "true";
    if (page.rel === focused) refocus = choice;
    const meta = el("span", "row");
    const category = el("span", "small muted", labelCategory(page.category));
    const dot = el("i", "swatch");
    const categoryIndex = ["howto", "concepts", "projects", "decisions", "queries"].indexOf(page.category);
    dot.style.background = categoryColors[categoryIndex < 0 ? 5 : categoryIndex];
    meta.append(dot, category, statusChip(page.status));
    const path = el("span", "mono small muted path-ellipsis", page.rel); path.title = page.rel;
    choice.append(el("strong", "wrap", page.title), path, meta);
    return choice;
  });
  if (!nodes.length) nodes.push(el("p", "empty", tr("noPages")));
  if (error) nodes.unshift(el("p", "status-message warning", error));
  root.replaceChildren(...nodes);
  refocus?.focus({ preventScroll: true });
}

/** Resolves a `superseded_by` value (path, name or [[wikilink|alias]]) against the page list. */
function resolveLink(value: string): { rel?: string; text: string } {
  const inner = value.trim().replace(/^\[\[|\]\]$/g, "");
  const [target, alias] = inner.split("|");
  const name = target.split("#")[0].trim().replace(/\.md$/i, "") + ".md";
  const pages = state.pages.value ?? [];
  const page = pages.find((item) => item.rel === name || item.rel === "wiki/" + name)
    ?? pages.find((item) => item.rel.split("/").pop() === name.split("/").pop());
  return { rel: page?.rel, text: alias?.trim() || page?.title || target.trim() };
}

function lineageSection(page: VaultPageDetail): HTMLElement {
  const section = el("div", "stack");
  section.append(el("h4", "", tr("lineage")));
  if (page.supersededBy) {
    const { rel, text } = resolveLink(page.supersededBy);
    const row = el("div", "row");
    row.append(el("span", "muted", tr("replacedBy")), rel ? pageLink(rel, text) : el("span", "wrap", text));
    section.append(row);
  }
  if (page.replaces.length) {
    const row = el("div", "row");
    row.append(el("span", "muted", tr("replaces")));
    page.replaces.forEach((rel) => row.append(pageLink(rel, resolveLink(rel).text)));
    section.append(row);
  }
  if (!page.supersededBy && !page.replaces.length) section.append(el("p", "muted", tr("noLineage")));
  return section;
}

function pageActions(page: VaultPageDetail): HTMLElement {
  const row = el("div", "row");
  if (isStale(page.status)) {
    const restore = button(tr("restore"), () => void changePageStatus("restore", page.rel), "btn primary");
    restore.disabled = state.mutating;
    row.append(restore);
    return row;
  }
  const candidates = (state.pages.value ?? []).filter((item) => item.rel !== page.rel && !isStale(item.status));
  if (state.pages.value && !candidates.length) {
    row.append(el("p", "muted", tr("noReplacement")));
    return row;
  }
  if (!candidates.some((item) => item.rel === state.replacement)) state.replacement = "";
  const select = el("select", "grow");
  select.ariaLabel = tr("replacement");
  select.append(new Option(tr("chooseReplacement"), ""),
    ...candidates.map((item) => new Option(`${item.title} — ${item.rel}`, item.rel)));
  select.value = state.replacement;
  const supersede = button(tr("supersede"), () => void changePageStatus("supersede", page.rel, state.replacement));
  supersede.disabled = state.mutating || !state.replacement;
  select.addEventListener("change", () => {
    state.replacement = select.value;
    supersede.disabled = state.mutating || !select.value;
  });
  row.append(select, supersede);
  return row;
}

async function copyText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(tr("copied")); }
  catch { toast(tr("copyFailed"), true); }
}

function renderMarkdownDom(body: string): HTMLElement {
  const root = el("div", "markdown-body");
  const inline = (parent: HTMLElement, text: string) => {
    const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[\[[^\]]+\]\])/g;
    for (const part of text.split(pattern)) {
      if (part.startsWith("`") && part.endsWith("`")) parent.append(el("code", "", part.slice(1, -1)));
      else if (part.startsWith("**") && part.endsWith("**")) parent.append(el("strong", "", part.slice(2, -2)));
      else if (part.startsWith("[[") && part.endsWith("]]")) {
        const target = resolveLink(part);
        parent.append(target.rel ? pageLink(target.rel, target.text) : el("span", "", target.text));
      } else parent.append(document.createTextNode(part));
    }
  };
  const lines = body.split(/\r?\n/); let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const code: string[] = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = el("pre", "preview"); pre.append(el("code", "", code.join("\n"))); root.append(pre); continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) { const h = el(("h" + heading[1].length) as "h1" | "h2" | "h3" | "h4"); inline(h, heading[2]); root.append(h); i++; continue; }
    if (/^\s*---\s*$/.test(line)) { root.append(el("hr")); i++; continue; }
    const list = /^\s*(?:([-*+])\s+|(\d+)\.\s+)(.*)$/.exec(line);
    if (list) {
      const ordered = !!list[2]; const group = el(ordered ? "ol" : "ul");
      while (i < lines.length) {
        const item = /^\s*(?:([-*+])\s+|(\d+)\.\s+)(.*)$/.exec(lines[i]);
        if (!item || !!item[2] !== ordered) break;
        const li = el("li"); inline(li, item[3]); group.append(li); i++;
      }
      root.append(group); continue;
    }
    if (/^\s*>/.test(line)) {
      const quote = el("blockquote");
      while (i < lines.length && /^\s*>/.test(lines[i])) { if (quote.childNodes.length) quote.append(el("br")); inline(quote, lines[i++].replace(/^\s*>\s?/, "")); }
      root.append(quote); continue;
    }
    const paragraph = el("p"); inline(paragraph, line); root.append(paragraph); i++;
  }
  return root;
}

function renderDetail(): void {
  const root = byId("page-detail");
  const { value: page, error, loading } = state.page;
  if (!page) { empty(root, error ?? tr(loading ? "loading" : "selectPage"), !!error); return; }
  const head = el("div", "row space");
  head.append(el("h3", "wrap", page.title), statusChip(page.status));
  const meta = el("div", "row");
  meta.append(chip(labelCategory(page.category)), el("span", "small muted", `${tr("updated")} · ${page.updated || tr("none")}`));
  const path = el("div", "row");
  path.append(el("span", "mono small muted wrap", page.rel), button(tr("copy"), () => void copyText(page.rel), "btn"));
  root.replaceChildren(head, meta, path);
  if (isStale(page.status)) {
    const banner = el("div", "superseded-banner row space");
    const info = el("div", "row"); info.append(el("strong", "", tr("superseded")));
    if (page.supersededBy) { const target = resolveLink(page.supersededBy); info.append(el("span", "", tr("replacedBy")), target.rel ? pageLink(target.rel, target.text) : el("span", "wrap", target.text)); }
    banner.append(info, pageActions(page)); root.append(banner);
  }
  if (page.summary) root.append(el("p", "summary-callout", page.summary));
  if (page.tags.length) { const tags = el("div", "row"); page.tags.forEach((tag) => tags.append(chip(tag))); root.append(tags); }
  if (page.supersededBy || page.replaces.length) root.append(lineageSection(page));
  const modes = el("div", "seg"); modes.setAttribute("role", "group"); modes.ariaLabel = tr("markdown");
  const content = el("div", "markdown-content");
  const formatted = button(tr("formatted"), () => show(false), "");
  const raw = button(tr("raw"), () => show(true), "");
  const show = (isRaw: boolean) => {
    formatted.ariaPressed = String(!isRaw); raw.ariaPressed = String(isRaw);
    content.replaceChildren(isRaw ? el("pre", "preview", page.body) : renderMarkdownDom(page.body));
  };
  modes.append(formatted, raw); show(false); root.append(modes, content);
  const frontmatter = el("details");
  frontmatter.append(el("summary", "", tr("frontmatter")), el("pre", "preview", page.raw.slice(0, page.raw.length - page.body.length).trim() || tr("none")));
  root.append(frontmatter);
  if (!isStale(page.status)) { const actions = el("details"); actions.append(el("summary", "", tr("supersede")), pageActions(page)); root.append(actions); }
}

async function changePageStatus(action: "supersede" | "restore", rel: string, by?: string): Promise<void> {
  if (state.mutating || (action === "supersede" && !by)) return;
  state.mutating = true;
  renderDetail();
  try {
    await request("vault_page_status", "/api/pages/" + action, { action, rel, ...(by ? { by } : {}) }, true);
    state.replacement = "";
    toast(tr(action === "restore" ? "restored" : "supersededToast"));
  } catch (err) {
    if (canReport(err)) toast(describeError(err), true);
  } finally {
    state.mutating = false;
    renderDetail();
    if (!state.authRequired) {
      refreshPages();
      void loadStatus();
    }
  }
}

// --- Search Inspector ---

async function runSearch(): Promise<void> {
  const query = byId<HTMLInputElement>("search-input").value.trim();
  if (!query) return;
  const seq = ++latest.search;
  state.query = query;
  state.search = { loading: true };
  renderSearch();
  try {
    const data = await request<{ ok: boolean; response?: SearchResponse; error?: string }>(
      "app_search",
      "/api/search",
      {
        query,
        k: Number(byId<HTMLSelectElement>("search-limit").value),
        includeSuperseded: !byId<HTMLInputElement>("exclude-superseded").checked,
      },
      true,
      true,
    );
    if (seq !== latest.search) return;
    state.search = data.ok && data.response ? { value: data.response } : { error: data.error ?? tr("failed") };
  } catch (err) {
    if (seq !== latest.search || !canReport(err)) return;
    state.search = { error: describeError(err) };
  }
  renderSearch();
}

/** Appends `text` to `parent`, wrapping query terms in <mark> using DOM nodes only. */
function highlight(parent: HTMLElement, text: string, query: string): HTMLElement {
  const terms = Array.from(new Set(query.split(/\s+/).filter(Boolean)))
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) {
    parent.append(text);
    return parent;
  }
  // With one capture group, split() puts the matches at the odd indexes.
  text.split(new RegExp(`(${terms.join("|")})`, "giu")).forEach((part, i) => {
    if (part) parent.append(i % 2 ? el("mark", "", part) : part);
  });
  return parent;
}

function renderSearch(): void {
  const root = byId("search-results");
  const { value, error, loading } = state.search;
  byId<HTMLButtonElement>("search-btn").disabled = !!loading;
  if (!value) {
    if (error || loading) empty(root, error ?? tr("loading"), !!error);
    else root.replaceChildren(el("div", "card empty-state muted", tr("searchHint")));
    return;
  }

  const summary = el("div", "row");
  summary.append(
    chip(tr(value.mode), "active"),
    chip(`${tr("results")} ${value.results.length}`),
    chip(`${tr("hits")} ${value.keywordHits}`),
    chip(`${tr("similarity")} ${percent(value.bestSimilarity)}`),
  );
  const nodes: HTMLElement[] = [];
  if (value.weak) nodes.push(el("p", "status-message warning", tr("weak")));
  nodes.push(summary);
  if (value.vectorError) nodes.push(el("p", "muted small wrap", value.vectorError));
  if (!value.results.length) nodes.push(el("p", "empty", tr("noResults")));

  const top = Math.max(0, ...value.results.map((result) => result.score));
  for (const result of value.results) {
    const card = el("article", "card stack");
    const head = el("div", "row space");
    const title = button("", () => openInExplorer(result.rel), "result-title");
    highlight(title, result.title, state.query);
    const badges = el("div", "row");
    if (isStale(result.status)) badges.append(chip(tr("supersededBadge"), "stale"));
    if (result.followedFrom) badges.append(chip(`${tr("replacesBadge")} ${result.followedFrom}`, "active"));
    const score = chip(percent(top > 0 ? Math.max(0, result.score / top) : 0));
    score.title = `${tr("score")} ${result.score}`;
    badges.append(score); head.append(title, badges);

    const bar = el("progress");
    bar.max = 1;
    bar.value = top > 0 ? result.score / top : 0;
    bar.ariaLabel = tr("relativeScore");

    card.append(
      head,
      el("p", "mono small muted wrap", result.rel),
      bar,
      el("p", "muted small", `${tr("score")} ${result.score.toLocaleString(locale(), { maximumFractionDigits: 4 })}`),
    );
    if (result.heading) card.append(highlight(el("h4", "wrap"), result.heading, state.query));
    card.append(highlight(el("p", "search-snippet wrap"), result.text, state.query));
    nodes.push(card);
  }
  root.replaceChildren(...nodes);
}

// --- Bindings ---

async function refreshAll(): Promise<void> {
  await loadStatus();
  if (state.authRequired) return;
  if (state.tab === "reviews" || state.reviews.value) void loadReviews();
  if (state.tab === "explorer" || state.pages.value) refreshPages();
}

tabNames.forEach((name, index) => {
  const control = byId<HTMLButtonElement>("tab-" + name);
  control.addEventListener("click", () => panelTab(name));
  control.addEventListener("keydown", (event) => {
    const targets: Record<string, number> = {
      ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabNames.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    panelTab(tabNames[(target + tabNames.length) % tabNames.length], true);
  });
});

document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((control) => {
  control.addEventListener("click", () => {
    const next = control.dataset.lang;
    if (next !== "en" && next !== "ko") return;
    chosenLocale = next;
    try {
      localStorage.setItem(localeKey, next);
    } catch {
      // The choice still applies to the current session.
    }
    renderLocale();
  });
});

byId("refresh-btn").addEventListener("click", () => void refreshAll());

byId("token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId<HTMLInputElement>("token-input");
  const value = input.value.trim();
  if (!value) return;
  api.setToken(value);
  input.value = "";
  state.tokenRejected = true;
  state.statusLoading = false;
  void loadStatus().then(() => {
    if (!state.authRequired) panelTab(state.tab);
  });
});

byId("clear-token-btn").addEventListener("click", () => {
  api.clearToken();
  state.tokenRejected = false;
  void loadStatus();
});

document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((control) => {
  control.addEventListener("click", () => void runAction(control.dataset.action as QuickAction));
});
byId("copy-output").addEventListener("click", () => void copyText(byId("action-out").textContent ?? ""));
byId("show-output").addEventListener("click", () => panelTab("activity", true));

byId("page-filter").addEventListener("input", renderPages);
byId("category-filter").addEventListener("change", renderPages);
document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((control) => {
  control.addEventListener("click", () => {
    state.filter = control.dataset.filter ?? "all";
    document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((other) => {
      other.ariaPressed = String(other === control);
    });
    renderPages();
  });
});

byId("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void runSearch();
});
for (const id of ["exclude-superseded", "search-limit"]) {
  byId(id).addEventListener("change", () => { if (state.query) void runSearch(); });
}

document.addEventListener("keydown", (event) => {
  if (state.authRequired) return;
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
  if (event.key === "/" && (state.tab === "explorer" || state.tab === "search")) {
    event.preventDefault(); byId<HTMLInputElement>(state.tab === "explorer" ? "page-filter" : "search-input").focus(); return;
  }
  if (state.tab !== "reviews") return;
  // Fall back to the physical key so the shortcuts work while a Korean IME is active.
  const key = (/^[a-z]$/i.test(event.key) ? event.key : event.code.replace(/^Key/, "")).toLowerCase();
  if (key === "j" || key === "k") stepReview(key === "j" ? 1 : -1);
  else if ((key === "a" || key === "d") && !event.repeat) {
    void decideReview(key === "a" ? "approve" : "dismiss", state.currentReview);
  } else return;
  event.preventDefault();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !state.authRequired) void loadStatus();
});

renderLocale();
void modeReady.then((app) => {
  if (!app) void loadStatus();
  // An MCP host normally pushes the status with the tool result; fetch only if it does not.
  else window.setTimeout(() => { if (!state.status) void loadStatus(); }, 600);
});

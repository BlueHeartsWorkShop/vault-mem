import type { Locale } from "@blueheartsworkshop/vault-mem-core";

export const en = { project: "Project", tag: "Tag", since: "Updated since", projectPlaceholder: "e.g. vault-mem", tagPlaceholder: "e.g. rust", sincePlaceholder: "YYYY-MM-DD", clearFilters: "Clear filters",
  title: "Vault Mem Console", sections: "Console sections", language: "Language", openReview: "Open review", explorerPendingBanner: "This page has a pending supersede review.", candidateLabel: "Candidate",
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
  supersededBadge: "SUPERSEDED", pendingSupersedeBadge: "Pending review",
  possiblySupersededHint: "Possibly superseded (pending review):", pipeline: "Pipeline activity", noEvents: "No pipeline events yet.",
  ok: "OK", warn: "Warning", error: "Error", actionOutput: "Latest action output", noOutput: "No action run in this session.",
  failed: "Operation failed", done: "Complete", busy: "Busy",
  changeSummary: "What changed (Old → New)", oldLabel: "Old", newLabel: "New", sameSummary: "Same summary",
  sectionChanges: "Sections", tagChanges: "Tags", more: "more", chars: "chars",
  approveNote: "Approving only marks the old page frontmatter as superseded (body preserved, restorable in Explorer).",
  reset: "Reset", copy: "Copy", copied: "Copied to clipboard.", copyFailed: "Could not copy to clipboard.", close: "Close",
  formatted: "Formatted", raw: "Raw", searchHint: "Search with keywords or a question to combine keyword and semantic matches.",
  syncHint: "Sync source files.", indexHint: "Update the search index.", lintHint: "Check the vault for issues.",
  nightlyHint: "Run the nightly pipeline.", navigate: "navigate", approveShort: "approve", dismissShort: "dismiss",
  diffScope: "Diff source", documentDiff: "Document diff", frontmatterDiff: "Frontmatter patch",
  light: "Light", dark: "Dark", system: "System", theme: "Theme",
  connections: "Connections",
  backlinks: "Backlinks",
  outgoingLinks: "Outgoing links",
  noBacklinks: "No backlinks yet.",
  supersededByKind: "superseded_by",
  staleReview: "Stale review",
  expiredBadge: "Expired",
  reviewDueBadge: "Review due",
  overdueDays: "days overdue",
  temporal: "Temporal",
  verifyAction: "Mark verified",
  verifiedToast: "Page marked verified.",
  staleApproveNote: "Approving updates verified_at and updated in the frontmatter while preserving the note body and validity dates.",
  validUntil: "Valid until",
  reviewAfter: "Review after",
  verifiedAt: "Verified at",
  allReviews: "All",
  supersedeFilter: "Supersede",
  staleFilter: "Stale",
  knowledgeGaps: "Knowledge gaps",
  gapQueries: "Queries",
  gapZeroHits: "Zero hits",
  gapWeakHits: "Weak evidence",
  noKnowledgeGaps: "No knowledge gaps recorded.",
  gapCount: "Searches",
  reranked: "Reranked",
} as const;

export type Label = keyof typeof en;

export const ko: Record<Label, string> = { project: "프로젝트", tag: "태그", since: "기준일 이후", projectPlaceholder: "예: vault-mem", tagPlaceholder: "예: rust", sincePlaceholder: "YYYY-MM-DD", clearFilters: "필터 초기화",
  title: "Vault Mem Console", sections: "콘솔 탭", language: "언어", openReview: "검토하기", explorerPendingBanner: "이 페이지에 대체(supersede) 검토가 대기 중입니다.", candidateLabel: "후보 문서",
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
  supersededBadge: "대체됨", pendingSupersedeBadge: "대체 검토 중",
  possiblySupersededHint: "대체 후보 검토 중:", pipeline: "파이프라인 활동", noEvents: "파이프라인 이벤트가 아직 없습니다.",
  ok: "정상", warn: "경고", error: "오류", actionOutput: "최근 작업 출력", noOutput: "이 세션에서 실행한 작업이 없습니다.",
  failed: "작업 실패", done: "완료", busy: "실행 중",
  changeSummary: "과거 vs 새 문서 차이점", oldLabel: "이전", newLabel: "신규", sameSummary: "요약 동일",
  sectionChanges: "섹션 변화", tagChanges: "태그 변화", more: "개 더", chars: "자",
  approveNote: "승인 시 이전 문서의 프론트매터만 superseded로 표시되며 본문은 유지됩니다 (탐색기에서 복원 가능).",
  reset: "초기화", copy: "복사", copied: "클립보드에 복사했습니다.", copyFailed: "클립보드에 복사하지 못했습니다.", close: "닫기",
  formatted: "읽기", raw: "원문", searchHint: "키워드나 질문을 입력하면 키워드와 의미 기반 검색을 함께 활용합니다.",
  syncHint: "원본 파일을 동기화합니다.", indexHint: "검색 인덱스를 갱신합니다.", lintHint: "볼트의 문제를 검사합니다.",
  nightlyHint: "야간 파이프라인을 실행합니다.", navigate: "이동", approveShort: "승인", dismissShort: "기각",
  diffScope: "비교 대상", documentDiff: "본문 비교", frontmatterDiff: "프론트매터 적용",
  light: "라이트", dark: "다크", system: "시스템", theme: "테마",
  connections: "연결 문서",
  backlinks: "백링크",
  outgoingLinks: "연결된 문서",
  noBacklinks: "이 문서를 참조하는 백링크가 없습니다.",
  supersededByKind: "대체 참조",
  staleReview: "만료·재검토",
  expiredBadge: "만료됨",
  reviewDueBadge: "검토 필요",
  overdueDays: "일 경과",
  temporal: "유효기간",
  verifyAction: "검증 완료",
  verifiedToast: "문서를 검증 완료로 표시했습니다.",
  staleApproveNote: "승인 시 본문과 기존 유효기간 필드는 유지하고 프론트매터의 verified_at과 updated를 오늘 날짜로 갱신합니다.",
  validUntil: "유효기한",
  reviewAfter: "재검토일",
  verifiedAt: "최종 검증",
  allReviews: "전체",
  supersedeFilter: "대체 검토",
  staleFilter: "만료·재검토",
  knowledgeGaps: "지식 공백",
  gapQueries: "검색어",
  gapZeroHits: "결과 없음",
  gapWeakHits: "근거 약함",
  noKnowledgeGaps: "기록된 지식 공백이 없습니다.",
  gapCount: "검색 횟수",
  reranked: "재정렬됨",
};

export const LOCALE_STORAGE_KEY = "vault-mem-monitor-locale";

export function loadSavedLocale(): Locale | undefined {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "ko" || saved === "en") return saved;
  } catch {
    // Session-only locale fallback when storage is unavailable (e.g. sandboxed iframe).
  }
  return undefined;
}

export function saveLocale(next: Locale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    // Ignore storage errors inside isolated iframes.
  }
}

export function isLabel(value: string): value is Label {
  return Object.hasOwn(en, value);
}

export function translate(loc: Locale, key: Label): string {
  return (loc === "ko" ? ko : en)[key];
}

export function labelCategory(loc: Locale, category: string): string {
  return ["howto", "concepts", "projects", "decisions", "queries", "other"].includes(category) && isLabel(category)
    ? translate(loc, category)
    : category;
}

export function formatTime(loc: Locale, value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(loc, { dateStyle: "short", timeStyle: "medium" }).format(date);
}

export function formatPercent(loc: Locale, value: number): string {
  return new Intl.NumberFormat(loc, { style: "percent", maximumFractionDigits: 1 }).format(value);
}

export function isStaleStatus(status: string): boolean {
  return ["superseded", "deprecated"].includes(status.trim().toLowerCase());
}

export function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

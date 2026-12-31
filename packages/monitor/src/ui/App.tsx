import React, { useCallback, useEffect, useRef, useState } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type {
  Locale,
  PendingReview,
  SearchResponse,
  VaultPageDetail,
  VaultPageSummary,
} from "@blueheartsworkshop/vault-mem-core";
import type { VaultMonitorStatus } from "../status.js";
import {
  describeError,
  formatTime,
  loadSavedLocale,
  saveLocale,
  translate,
  type Label,
} from "./i18n.js";
import { canReportError, createConsoleTransport, type ConsoleTransport } from "./transport.js";
import { OverviewTab, type ActionResult, type QuickAction } from "./components/OverviewTab.js";
import { ReviewsTab, type DiffMode, type DiffScope } from "./components/ReviewsTab.js";
import { ExplorerTab } from "./components/ExplorerTab.js";
import { SearchTab } from "./components/SearchTab.js";
import { ActivityTab } from "./components/ActivityTab.js";

const TAB_NAMES = ["overview", "reviews", "explorer", "search", "activity"] as const;
type TabName = typeof TAB_NAMES[number];
type ThemeMode = "system" | "light" | "dark";

export function VaultMemApp(): React.ReactElement {
  const [chosenLocale, setChosenLocale] = useState<Locale | undefined>(() => loadSavedLocale());
  const [hostLocale, setHostLocale] = useState<string | undefined>();
  const [hostTheme, setHostTheme] = useState<ThemeMode>("system");
  const [tab, setTab] = useState<TabName>("overview");

  const [status, setStatus] = useState<VaultMonitorStatus | undefined>();
  const [statusError, setStatusError] = useState("");
  const [statusLoading, setStatusLoading] = useState(false);

  const [reviews, setReviews] = useState<PendingReview[] | undefined>();
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsError, setReviewsError] = useState("");
  const [selectedReview, setSelectedReview] = useState("");
  const [diffModes, setDiffModes] = useState<Record<string, DiffMode>>({});
  const [diffScopes, setDiffScopes] = useState<Record<string, DiffScope>>({});

  const [pages, setPages] = useState<VaultPageSummary[] | undefined>();
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState("");
  const [selectedPage, setSelectedPage] = useState("");
  const [pageDetail, setPageDetail] = useState<VaultPageDetail | undefined>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [explorerFilter, setExplorerFilter] = useState("all");
  const [explorerCategory, setExplorerCategory] = useState("");
  const [explorerQuery, setExplorerQuery] = useState("");
  const [replacement, setReplacement] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [searchLimit, setSearchLimit] = useState(8);
  const [excludeSuperseded, setExcludeSuperseded] = useState(true);
  const [searchProject, setSearchProject] = useState("");
  const [searchCategory, setSearchCategory] = useState("");
  const [searchTag, setSearchTag] = useState("");
  const [searchSince, setSearchSince] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchResponse, setSearchResponse] = useState<SearchResponse | undefined>();

  const [runningAction, setRunningAction] = useState<QuickAction | undefined>();
  const [lastAction, setLastAction] = useState<{ name: QuickAction; result?: ActionResult } | undefined>();
  const [mutating, setMutating] = useState(false);

  const [authRequired, setAuthRequired] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenRejected, setTokenRejected] = useState(false);

  const [toast, setToast] = useState<{ message: string; error: boolean } | undefined>();
  const toastTimerRef = useRef<number | undefined>(undefined);
  const transportRef = useRef<ConsoleTransport | undefined>(undefined);
  const latestRef = useRef({ reviews: 0, pages: 0, page: 0, search: 0 });
  const isMcpRef = useRef(false);

  const locale: Locale =
    chosenLocale ??
    (hostLocale ? (hostLocale.startsWith("ko") ? "ko" : "en") : undefined) ??
    status?.locale ??
    (typeof navigator !== "undefined" && navigator.language.startsWith("ko") ? "ko" : "en");

  const tr = useCallback((k: Label) => translate(locale, k), [locale]);

  const showToast = useCallback((message: string, error = false) => {
    setToast({ message, error });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(undefined), 6000);
  }, []);

  const resetSession = useCallback(() => {
    transportRef.current?.bumpAuthVersion();
    setStatus(undefined);
    setStatusError("");
    setReviews(undefined);
    setSelectedReview("");
    setPages(undefined);
    setPageDetail(undefined);
    setSelectedPage("");
    setReplacement("");
    setSearchResponse(undefined);
    setSearchQuery("");
    setLastAction(undefined);
    setDiffModes({});
    setDiffScopes({});
  }, []);

  if (!transportRef.current) {
    transportRef.current = createConsoleTransport({
      onHostContext: (ctx) => {
        if (ctx.theme) setHostTheme(ctx.theme);
        if (ctx.locale !== undefined) setHostLocale(ctx.locale);
      },
      onStatusPush: (pushed) => {
        setStatus(pushed);
        setStatusError("");
        setAuthRequired(false);
        setTokenRejected(false);
      },
      onUnauthorized: () => {
        setAuthRequired(true);
        setTokenRejected((prev) => prev);
        resetSession();
      },
    });
  }

  const transport = transportRef.current;

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await transport.request<VaultMonitorStatus>("app_get_status", "/api/status");
      if (!next?.vault) throw new Error(tr("statusFailed"));
      setStatus(next);
      setStatusError("");
      setAuthRequired(false);
      setTokenRejected(false);
    } catch (err) {
      if (canReportError(err)) setStatusError(describeError(err));
    } finally {
      setStatusLoading(false);
    }
  }, [transport, tr]);

  const loadReviews = useCallback(async () => {
    const seq = ++latestRef.current.reviews;
    setReviewsLoading(true);
    setReviewsError("");
    try {
      const data = await transport.request<{ reviews: PendingReview[] }>("vault_reviews", "/api/reviews");
      if (seq !== latestRef.current.reviews) return;
      const list = data.reviews ?? [];
      setReviews(list);
      setSelectedReview((prev) => (list.some((r) => r.id === prev) ? prev : (list[0]?.id ?? "")));
    } catch (err) {
      if (seq === latestRef.current.reviews && canReportError(err)) setReviewsError(describeError(err));
    } finally {
      if (seq === latestRef.current.reviews) setReviewsLoading(false);
    }
  }, [transport]);

  const loadPages = useCallback(async () => {
    const seq = ++latestRef.current.pages;
    setPagesLoading(true);
    setPagesError("");
    try {
      const data = await transport.request<{ pages: VaultPageSummary[] }>("vault_pages", "/api/pages");
      if (seq !== latestRef.current.pages) return;
      setPages(data.pages ?? []);
    } catch (err) {
      if (seq === latestRef.current.pages && canReportError(err)) setPagesError(describeError(err));
    } finally {
      if (seq === latestRef.current.pages) setPagesLoading(false);
    }
  }, [transport]);

  const loadPageDetail = useCallback(
    async (rel: string) => {
      const seq = ++latestRef.current.page;
      setSelectedPage(rel);
      setReplacement("");
      setDetailLoading(true);
      setDetailError("");
      try {
        const data = await transport.request<{ page: VaultPageDetail }>(
          "vault_pages",
          `/api/page?rel=${encodeURIComponent(rel)}`,
          { rel },
        );
        if (seq !== latestRef.current.page) return;
        setPageDetail(data.page);
      } catch (err) {
        if (seq === latestRef.current.page && canReportError(err)) setDetailError(describeError(err));
      } finally {
        if (seq === latestRef.current.page) setDetailLoading(false);
      }
    },
    [transport],
  );

  const runAction = useCallback(
    async (name: QuickAction) => {
      if (runningAction) return;
      setRunningAction(name);
      try {
        const result = await transport.request<ActionResult>(
          "app_run_action",
          "/api/action",
          { action: name },
          true,
          true,
        );
        setLastAction({ name, result });
        showToast(
          `${tr(name)}: ${result.ok ? tr("done") : result.busy ? tr("busy") : tr("failed")}`,
          !result.ok && !result.busy,
        );
      } catch (err) {
        if (canReportError(err)) {
          const msg = describeError(err);
          setLastAction({ name, result: { ok: false, message: msg } });
          showToast(msg, true);
        }
      } finally {
        setRunningAction(undefined);
        void loadStatus();
        if (name === "lint") void loadReviews();
      }
    },
    [runningAction, transport, tr, showToast, loadStatus, loadReviews],
  );

  const runSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q) return;
    const seq = ++latestRef.current.search;
    setSearchLoading(true);
    setSearchError("");
    try {
      const data = await transport.request<{ ok: boolean; response?: SearchResponse; error?: string }>(
        "app_search",
        "/api/search",
        { query: q, k: searchLimit, includeSuperseded: !excludeSuperseded, ...(searchProject ? { project: searchProject } : {}), ...(searchCategory ? { category: searchCategory } : {}), ...(searchTag ? { tag: searchTag } : {}), ...(searchSince ? { since: searchSince } : {} ) },
        true,
        true,
      );
      if (seq !== latestRef.current.search) return;
      if (data.ok && data.response) setSearchResponse(data.response);
      else setSearchError(data.error ?? tr("failed"));
    } catch (err) {
      if (seq === latestRef.current.search && canReportError(err)) setSearchError(describeError(err));
    } finally {
      if (seq === latestRef.current.search) setSearchLoading(false);
    }
  }, [searchQuery, searchLimit, excludeSuperseded, searchProject, searchCategory, searchTag, searchSince, transport, tr]);

  const decideReview = useCallback(
    async (action: "approve" | "dismiss", id: string) => {
      if (mutating || !id) return;
      setMutating(true);
      try {
        const targetReview = reviews?.find((r) => r.id === id);
        await transport.request("vault_review_decide", `/api/reviews/${action}`, { action, id }, true);
        showToast(
          tr(
            action === "approve"
              ? targetReview?.kind === "stale"
                ? "verifiedToast"
                : "approved"
              : "dismissed",
          ),
        );
        setReviews((prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
        setSearchResponse((prev) => {
          if (!prev?.results) return prev;
          return {
            ...prev,
            results: prev.results.map((item) => {
              if (!item.pendingSupersede) return item;
              const nextNotices = item.pendingSupersede.filter((n) => n.reviewId !== id);
              if (nextNotices.length === item.pendingSupersede.length) return item;
              if (nextNotices.length === 0) {
                const { pendingSupersede: _, ...rest } = item;
                return rest;
              }
              return { ...item, pendingSupersede: nextNotices };
            }),
          };
        });
        if (action === "approve") {
          void loadPages();
          if (searchQuery.trim() && searchResponse) {
            void runSearch();
          }
        }
        void loadReviews();
        void loadStatus();
      } catch (err) {
        if (canReportError(err)) showToast(describeError(err), true);
      } finally {
        setMutating(false);
      }
    },
    [mutating, reviews, transport, tr, showToast, searchQuery, searchResponse, runSearch, loadPages, loadReviews, loadStatus],
  );

  const changePageStatus = useCallback(
    async (action: "supersede" | "restore", rel: string, by?: string) => {
      if (mutating || (action === "supersede" && !by)) return;
      setMutating(true);
      try {
        await transport.request(
          "vault_page_status",
          `/api/pages/${action}`,
          { action, rel, ...(by ? { by } : {}) },
          true,
        );
        setReplacement("");
        showToast(tr(action === "restore" ? "restored" : "supersededToast"));
        void loadPages();
        void loadPageDetail(rel);
        void loadStatus();
      } catch (err) {
        if (canReportError(err)) showToast(describeError(err), true);
      } finally {
        setMutating(false);
      }
    },
    [mutating, transport, tr, showToast, loadPages, loadPageDetail, loadStatus],
  );

  const handleTabChange = useCallback(
    (next: string) => {
      const target = next as TabName;
      setTab(target);
      if (target === "reviews" && !reviews) void loadReviews();
      if (target === "explorer" && !pages) void loadPages();
    },
    [reviews, pages, loadReviews, loadPages],
  );

  const handleOpenExplorer = useCallback(
    (filter: string, category = "") => {
      setExplorerFilter(filter);
      setExplorerCategory(category);
      setTab("explorer");
      if (!pages) void loadPages();
    },
    [pages, loadPages],
  );

  const handleOpenPage = useCallback(
    (rel?: string) => {
      setTab("explorer");
      if (!pages) void loadPages();
      if (rel) void loadPageDetail(rel);
    },
    [pages, loadPages, loadPageDetail],
  );

  const handleOpenReview = useCallback((reviewId: string) => {
    setSelectedReview(reviewId);
    setTab("reviews");
    if (!reviews) void loadReviews();
  }, [reviews, loadReviews]);

  const handleCopy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(tr("copied"));
      } catch {
        showToast(tr("copyFailed"), true);
      }
    },
    [tr, showToast],
  );

  const handleLocale = useCallback((next: Locale) => {
    setChosenLocale(next);
    saveLocale(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  // Auto-load reviews if status shows pending but none loaded (ensures explorer & search badges/banners update)
  useEffect(() => {
    if (status?.pendingReviews && status.pendingReviews > 0 && reviews === undefined && !reviewsLoading) {
      void loadReviews();
    }
  }, [status, reviews, reviewsLoading, loadReviews]);

  useEffect(() => {
    void (async () => {
      isMcpRef.current = await transport.connect();
      await loadStatus();
    })();
  }, [transport, loadStatus]);

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    transport.setToken(cleaned);
    setTokenInput("");
    setTokenRejected(false);
    await loadStatus();
  };

  const pendingCount = reviews ? reviews.length : (status?.pendingReviews ?? 0);

  return (
    <Theme theme={neutralTheme} mode={hostTheme}>
      <div id="app-shell">
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <VStack gap={0.5}>
              <HStack gap={2} vAlign="center">
                <Heading level={1}>{tr("title")}</Heading>
                {status ? (
                  <Badge
                    variant={status.health === "ok" ? "success" : status.health === "warn" ? "warning" : "error"}
                    label={status.health === "ok" ? tr("healthy") : status.health === "warn" ? tr("degraded") : tr("attention")}
                  />
                ) : null}
              </HStack>
              {status ? (
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {status.vaultPath} · {tr("updated")} {formatTime(locale, status.generatedAt)}
                </Text>
              ) : null}
            </VStack>

            <HStack gap={2} wrap="wrap" vAlign="center">
              <div id="language-toggle" role="group" aria-label={tr("language")}>
                <SegmentedControl
                  label={tr("language")}
                  size="sm"
                  value={locale}
                  onChange={(v) => handleLocale(v as Locale)}
                >
                  <SegmentedControlItem value="en" label="EN" />
                  <SegmentedControlItem value="ko" label="KO" />
                </SegmentedControl>
              </div>
              {!isMcpRef.current && transport.hasToken() ? (
                <Button
                  label={tr("clearToken")}
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    transport.clearToken();
                    setAuthRequired(true);
                    resetSession();
                  }}
                />
              ) : null}
              <Button
                label={tr("refresh")}
                variant="secondary"
                size="sm"
                isLoading={statusLoading}
                onClick={() => {
                  void loadStatus();
                  if (tab === "reviews") void loadReviews();
                  if (tab === "explorer") void loadPages();
                }}
              />
            </HStack>
          </HStack>

          <TabList value={tab} onChange={handleTabChange} hasDivider edge="outsetStart">
            <Tab value="overview" label={tr("overview")} />
            <Tab
              value="reviews"
              label={tr("reviews")}
              endContent={pendingCount > 0 ? <Badge variant="warning" label={pendingCount} /> : undefined}
            />
            <Tab value="explorer" label={tr("explorer")} />
            <Tab value="search" label={tr("search")} />
            <Tab value="activity" label={tr("activity")} />
          </TabList>

          {tab === "overview" ? (
            <OverviewTab
              locale={locale}
              status={status}
              statusError={statusError}
              runningAction={runningAction}
              lastAction={lastAction}
              onRunAction={(name) => void runAction(name)}
              onOpenExplorer={handleOpenExplorer}
              onOpenReviews={() => handleTabChange("reviews")}
              onOpenActivity={() => handleTabChange("activity")}
            />
          ) : null}

          {tab === "reviews" ? (
            <ReviewsTab
              locale={locale}
              reviews={reviews}
              loading={reviewsLoading}
              error={reviewsError}
              selectedId={selectedReview}
              mutating={mutating}
              diffModes={diffModes}
              diffScopes={diffScopes}
              onSelect={setSelectedReview}
              onSetDiffMode={(id, mode) => setDiffModes((prev) => ({ ...prev, [id]: mode }))}
              onSetDiffScope={(id, scope) => setDiffScopes((prev) => ({ ...prev, [id]: scope }))}
              onDecide={(action, id) => void decideReview(action, id)}
              onOpenExplorer={handleOpenPage}
            />
          ) : null}

          {tab === "explorer" ? (
            <ExplorerTab
              locale={locale}
              pages={pages}
              loading={pagesLoading}
              error={pagesError}
              selectedRel={selectedPage}
              pageDetail={pageDetail}
              detailLoading={detailLoading}
              detailError={detailError}
              filter={explorerFilter}
              category={explorerCategory}
              searchQuery={explorerQuery}
              replacement={replacement}
              mutating={mutating}
              onFilterChange={setExplorerFilter}
              onCategoryChange={setExplorerCategory}
              onSearchQueryChange={setExplorerQuery}
              onReplacementChange={setReplacement}
              onSelectPage={(rel) => void loadPageDetail(rel)}
              onCopy={(text) => void handleCopy(text)}
              onChangeStatus={(action, rel, by) => void changePageStatus(action, rel, by)}
              pendingReviews={reviews ?? []}
              onOpenReview={handleOpenReview}
            />
          ) : null}

          {tab === "search" ? (
            <SearchTab
              locale={locale}
              query={searchQuery}
              limit={searchLimit}
              excludeSuperseded={excludeSuperseded}
              loading={searchLoading}
              error={searchError}
              response={searchResponse}
              onQueryChange={setSearchQuery}
              onLimitChange={setSearchLimit}
              onExcludeChange={setExcludeSuperseded}
              onSearch={() => void runSearch()}
              onOpenPage={handleOpenPage}
              onOpenReview={handleOpenReview}
              project={searchProject}
              category={searchCategory}
              tag={searchTag}
              since={searchSince}
              onProjectChange={setSearchProject}
              onCategoryChange={setSearchCategory}
              onTagChange={setSearchTag}
              onSinceChange={setSearchSince}
              onClearFilters={() => {
                setSearchProject("");
                setSearchCategory("");
                setSearchTag("");
                setSearchSince("");
              }}
            />
          ) : null}

          {tab === "activity" ? (
            <ActivityTab locale={locale} status={status} lastAction={lastAction} />
          ) : null}
        </VStack>

        <Dialog isOpen={authRequired} onOpenChange={() => {}} purpose="required" width={420} padding={4}>
          <form onSubmit={(e) => void handleTokenSubmit(e)}>
            <VStack gap={3}>
              <Heading level={2}>{tr("tokenHeading")}</Heading>
              <Text color="secondary" size="sm">{tr("tokenHelp")}</Text>
              {tokenRejected ? <Banner status="error" title={tr("tokenRejected")} /> : null}
              <TextInput
                label={tr("tokenHeading")}
                isLabelHidden
                type="password"
                hasAutoFocus
                value={tokenInput}
                onChange={setTokenInput}
              />
              <HStack hAlign="end">
                <Button type="submit" label={tr("connect")} variant="primary" isDisabled={!tokenInput.trim()} />
              </HStack>
            </VStack>
          </form>
        </Dialog>

        {toast ? (
          <div className="vm-toast" role="status" aria-live="polite">
            <Banner
              status={toast.error ? "error" : "success"}
              title={toast.message}
              isDismissable
              dismissLabel={tr("close")}
              onDismiss={() => setToast(undefined)}
            />
          </div>
        ) : null}
      </div>
    </Theme>
  );
}

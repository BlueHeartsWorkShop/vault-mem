import React, { useMemo, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { Locale, PendingReview, VaultPageDetail, VaultPageSummary } from "@blueheartsworkshop/vault-mem-core";
import { formatPercent, isStaleStatus, labelCategory, translate, type Label } from "../i18n.js";
import { MarkdownView } from "./MarkdownView.js";

type Props = {
  locale: Locale;
  pages?: VaultPageSummary[];
  loading?: boolean;
  error?: string;
  selectedRel: string;
  pageDetail?: VaultPageDetail;
  detailLoading?: boolean;
  detailError?: string;
  filter: string;
  category: string;
  searchQuery: string;
  replacement: string;
  mutating: boolean;
  onFilterChange: (next: string) => void;
  onCategoryChange: (next: string) => void;
  onSearchQueryChange: (next: string) => void;
  onReplacementChange: (next: string) => void;
  onSelectPage: (rel: string) => void;
  onCopy: (text: string) => void;
  onChangeStatus: (action: "supersede" | "restore", rel: string, by?: string) => void;
  pendingReviews?: PendingReview[];
  onOpenReview: (reviewId: string) => void;
};

export function ExplorerTab({
  locale,
  pages,
  loading,
  error,
  selectedRel,
  pageDetail,
  detailLoading,
  detailError,
  filter,
  category,
  searchQuery,
  replacement,
  mutating,
  onFilterChange,
  onCategoryChange,
  onSearchQueryChange,
  onReplacementChange,
  onSelectPage,
  onCopy,
  onChangeStatus,
  pendingReviews,
  onOpenReview,
}: Props): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);
  const [viewMode, setViewMode] = useState<"formatted" | "raw">("formatted");

  const allPages = pages ?? [];
  const backlinks = pageDetail?.backlinks ?? [];
  const outgoingLinks = pageDetail?.outgoingLinks ?? [];
  const supersededTargetRel = outgoingLinks.find((l) => l.kind === "superseded_by")?.rel ?? pageDetail?.supersededBy ?? "";
  const pendingByOldRel = useMemo(() => {
    const map = new Map<string, PendingReview[]>();
    for (const review of pendingReviews ?? []) {
      if (review.kind !== "supersede" || !review.oldRel) continue;
      const list = map.get(review.oldRel) ?? [];
      list.push(review);
      map.set(review.oldRel, list);
    }
    return map;
  }, [pendingReviews]);
  const detailPending = pageDetail && !isStaleStatus(pageDetail.status)
    ? (pendingByOldRel.get(pageDetail.rel) ?? [])
    : [];
  const categories = useMemo(
    () => [...new Set(allPages.map((p) => p.category).filter(Boolean))].sort(),
    [allPages],
  );

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPages.filter((p) => {
      if (filter === "active" && isStaleStatus(p.status)) return false;
      if (filter === "superseded" && !isStaleStatus(p.status)) return false;
      if (category && p.category !== category) return false;
      if (q && !`${p.title} ${p.rel}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allPages, filter, category, searchQuery]);

  const replacementOptions = useMemo(
    () =>
      allPages
        .filter((p) => p.rel !== selectedRel && !isStaleStatus(p.status))
        .map((p) => ({ value: p.rel, label: p.title || p.rel })),
    [allPages, selectedRel],
  );

  return (
    <VStack gap={3}>
      <Card padding={3}>
        <HStack gap={2} wrap="wrap" vAlign="end">
          <div style={{ flex: "1 1 200px", minWidth: 160 }}>
            <TextInput
              label={tr("filterPages")}
              isLabelHidden
              type="search"
              hasClear
              placeholder={tr("filterPages")}
              value={searchQuery}
              onChange={onSearchQueryChange}
            />
          </div>
          <Selector
            label={tr("category")}
            isLabelHidden
            size="sm"
            value={category || "__all__"}
            onChange={(v) => onCategoryChange(!v || v === "__all__" ? "" : v)}
            options={[
              { value: "__all__", label: tr("allCategories") },
              ...categories.map((c) => ({ value: c, label: labelCategory(locale, c) })),
            ]}
          />
          <SegmentedControl label={tr("status")} size="sm" value={filter} onChange={onFilterChange}>
            <SegmentedControlItem value="all" label={tr("all")} />
            <SegmentedControlItem value="active" label={tr("active")} />
            <SegmentedControlItem value="superseded" label={tr("superseded")} />
          </SegmentedControl>
        </HStack>
      </Card>

      {error ? <Banner status="error" title={tr("failed")} description={error} /> : null}

      <div className="vm-split-pane">
        <div className="vm-list-scroll" role="list" aria-label={tr("vaultExplorer")}>
          {loading && allPages.length === 0 ? (
            <Card padding={3}><Text color="secondary">{tr("loading")}</Text></Card>
          ) : visible.length === 0 ? (
            <Card padding={3}><EmptyState title={tr("noPages")} isCompact /></Card>
          ) : (
            visible.map((p) => {
              const stale = isStaleStatus(p.status);
              const hasPending = !stale && (pendingByOldRel.get(p.rel)?.length ?? 0) > 0;
              return (
                <button
                  key={p.rel}
                  type="button"
                  className="vm-list-item"
                  aria-current={selectedRel === p.rel ? "true" : undefined}
                  onClick={() => onSelectPage(p.rel)}
                >
                  <div className="vm-list-item-head">
                    <span className="vm-truncate"><Text type="label" weight="semibold">{p.title || p.rel}</Text></span>
                    <Badge
                      variant={stale || hasPending ? "warning" : "success"}
                      label={stale ? tr("supersededBadge") : hasPending ? tr("pendingSupersedeBadge") : tr("active")}
                    />
                  </div>
                  <span className="vm-truncate"><Text type="code" size="sm" color="secondary">{p.rel}</Text></span>
                </button>
              );
            })
          )}
        </div>

        <Card padding={4} id="page-detail">
          {detailLoading && !pageDetail ? (
            <Text color="secondary">{tr("loading")}</Text>
          ) : detailError ? (
            <Banner status="error" title={tr("failed")} description={detailError} />
          ) : !pageDetail ? (
            <EmptyState title={tr("selectPage")} isCompact />
          ) : (
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="start" wrap="wrap" gap={2}>
                <VStack gap={1}>
                  <Heading level={2}>{pageDetail.title || pageDetail.rel}</Heading>
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    <Text type="code" size="sm" color="secondary">{pageDetail.rel}</Text>
                    <Button label={tr("copy")} variant="ghost" size="sm" onClick={() => onCopy(pageDetail.rel)} />
                  </HStack>
                </VStack>
                <HStack gap={2} wrap="wrap">
                  <Badge variant="neutral" label={labelCategory(locale, pageDetail.category)} />
                  <Badge
                    variant={isStaleStatus(pageDetail.status) ? "warning" : "success"}
                    label={isStaleStatus(pageDetail.status) ? tr("supersededBadge") : tr("active")}
                  />
                </HStack>
              </HStack>

              {pageDetail.summary ? <Text color="secondary">{pageDetail.summary}</Text> : null}

              {detailPending.length > 0 ? (
                <Banner status="warning" title={tr("explorerPendingBanner")} collapsible={false}>
                  <VStack gap={2}>
                    {detailPending.map((review) => (
                      <HStack key={review.id} gap={2} wrap="wrap" vAlign="center">
                        <button
                          type="button"
                          className="vm-kpi-link vm-mono vm-wrap"
                          onClick={() => onSelectPage(review.newRel)}
                        >
                          {review.newTitle ? `${review.newTitle} (${review.newRel})` : review.newRel}
                        </button>
                        <Badge variant="warning" label={formatPercent(locale, review.confidence)} />
                        <Button
                          label={tr("openReview")}
                          variant="secondary"
                          size="sm"
                          onClick={() => onOpenReview(review.id)}
                        />
                      </HStack>
                    ))}
                  </VStack>
                </Banner>
              ) : null}

              {(pageDetail.replaces?.length || pageDetail.supersededBy) ? (
                <VStack gap={1}>
                  <Text type="supporting" color="secondary">{tr("lineage")}</Text>
                  <HStack gap={2} wrap="wrap">
                    {pageDetail.supersededBy ? (
                      <Button
                        label={`${tr("replacedBy")}: ${pageDetail.supersededBy}`}
                        variant="ghost"
                        size="sm"
                        onClick={() => onSelectPage(supersededTargetRel)}
                      />
                    ) : null}
                    {(pageDetail.replaces ?? []).map((rel) => (
                      <Button
                        key={rel}
                        label={`${tr("replaces")}: ${rel}`}
                        variant="ghost"
                        size="sm"
                        onClick={() => onSelectPage(rel)}
                      />
                    ))}
                  </HStack>
                </VStack>
              ) : null}

              <VStack gap={2}>
                <VStack gap={1}>
                  <HStack gap={2} vAlign="center">
                    <Text type="supporting" color="secondary">{tr("backlinks")}</Text>
                    <Badge variant="neutral" label={backlinks.length} />
                  </HStack>
                  {backlinks.length === 0 ? (
                    <Text size="sm" color="secondary">{tr("noBacklinks")}</Text>
                  ) : (
                    <HStack gap={2} wrap="wrap">
                      {backlinks.map((link) => (
                        <Button
                          key={`${link.rel}:${link.kind}`}
                          label={link.kind === "superseded_by" ? `${link.title || link.rel} (${tr("supersededByKind")})` : (link.title || link.rel)}
                          variant="ghost"
                          size="sm"
                          onClick={() => onSelectPage(link.rel)}
                        />
                      ))}
                    </HStack>
                  )}
                </VStack>
                {outgoingLinks.length > 0 ? (
                  <VStack gap={1}>
                    <HStack gap={2} vAlign="center">
                      <Text type="supporting" color="secondary">{tr("outgoingLinks")}</Text>
                      <Badge variant="neutral" label={outgoingLinks.length} />
                    </HStack>
                    <HStack gap={2} wrap="wrap">
                      {outgoingLinks.map((link) => (
                        <Button
                          key={`${link.rel}:${link.kind}`}
                          label={link.kind === "superseded_by" ? `${link.title || link.rel} (${tr("supersededByKind")})` : (link.title || link.rel)}
                          variant="ghost"
                          size="sm"
                          onClick={() => onSelectPage(link.rel)}
                        />
                      ))}
                    </HStack>
                  </VStack>
                ) : null}
              </VStack>

              <Divider />

              <HStack gap={2} wrap="wrap" vAlign="center">
                {isStaleStatus(pageDetail.status) ? (
                  <Button
                    label={tr("restore")}
                    variant="primary"
                    size="sm"
                    isLoading={mutating}
                    isDisabled={mutating}
                    onClick={() => onChangeStatus("restore", pageDetail.rel)}
                  />
                ) : (
                  <>
                    <Selector
                      label={tr("replacement")}
                      isLabelHidden
                      size="sm"
                      placeholder={tr("chooseReplacement")}
                      value={replacement || undefined}
                      onChange={(v) => onReplacementChange(v ?? "")}
                      options={replacementOptions}
                    />
                    <Button
                      label={tr("supersede")}
                      variant="secondary"
                      size="sm"
                      isLoading={mutating}
                      isDisabled={mutating || !replacement}
                      onClick={() => onChangeStatus("supersede", pageDetail.rel, replacement)}
                    />
                  </>
                )}
              </HStack>

              <Divider />

              <HStack hAlign="between" vAlign="center">
                <Text type="label" weight="medium">{tr("markdown")}</Text>
                <SegmentedControl
                  label={tr("markdown")}
                  size="sm"
                  value={viewMode}
                  onChange={(v) => setViewMode(v as "formatted" | "raw")}
                >
                  <SegmentedControlItem value="formatted" label={tr("formatted")} />
                  <SegmentedControlItem value="raw" label={tr("raw")} />
                </SegmentedControl>
              </HStack>

              {viewMode === "formatted" ? (
                <MarkdownView body={pageDetail.body} />
              ) : (
                <pre className="vm-pre">{pageDetail.body}</pre>
              )}
            </VStack>
          )}
        </Card>
      </div>
    </VStack>
  );
}

import React, { useEffect } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CodeDiff } from "@astryxdesign/core/CodeDiff";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Locale, PendingReview } from "@blueheartsworkshop/vault-mem-core";
import { formatPercent, translate, type Label } from "../i18n.js";

export type DiffMode = "unified" | "split";
export type DiffScope = "content" | "frontmatter";

type Props = {
  locale: Locale;
  reviews?: PendingReview[];
  loading?: boolean;
  error?: string;
  selectedId: string;
  mutating: boolean;
  diffModes: Record<string, DiffMode>;
  diffScopes: Record<string, DiffScope>;
  onSelect: (id: string) => void;
  onSetDiffMode: (id: string, mode: DiffMode) => void;
  onSetDiffScope: (id: string, scope: DiffScope) => void;
  onDecide: (action: "approve" | "dismiss", id: string) => void;
  onOpenExplorer: (rel?: string) => void;
};

const reasonMap: Record<string, Label> = {
  llm: "llm",
  tags: "tags",
  title: "titleReason",
  vector: "vector",
  temporal: "temporal",
};

function computeTagChanges(review: PendingReview): { added: string[]; removed: string[]; shared: string[] } {
  const oldSet = new Set(review.oldTags ?? []);
  const newSet = new Set(review.newTags ?? []);
  const added = [...newSet].filter((t) => !oldSet.has(t));
  const removed = [...oldSet].filter((t) => !newSet.has(t));
  const shared = [...oldSet].filter((t) => newSet.has(t));
  return { added, removed, shared };
}

export function ReviewsTab({
  locale,
  reviews,
  loading,
  error,
  selectedId,
  mutating,
  diffModes,
  diffScopes,
  onSelect,
  onSetDiffMode,
  onSetDiffScope,
  onDecide,
  onOpenExplorer,
}: Props): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);
  const list = reviews ?? [];
  const activeReview = list.find((r) => r.id === selectedId) ?? list[0];

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!list.length || !activeReview || mutating) return;
      const idx = list.findIndex((r) => r.id === activeReview.id);
      if (e.key === "j") {
        onSelect(list[Math.min(list.length - 1, idx + 1)]!.id);
      } else if (e.key === "k") {
        onSelect(list[Math.max(0, idx - 1)]!.id);
      } else if (e.key === "a") {
        onDecide("approve", activeReview.id);
      } else if (e.key === "d") {
        onDecide("dismiss", activeReview.id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list, activeReview, mutating, onSelect, onDecide]);

  if (loading && list.length === 0) {
    return (
      <Card padding={4}>
        <Text color="secondary">{tr("loading")}</Text>
      </Card>
    );
  }

  if (error && list.length === 0) {
    return <Banner status="error" title={tr("failed")} description={error} />;
  }

  if (list.length === 0) {
    return (
      <Card padding={5}>
        <EmptyState
          title={tr("noReviews")}
          description={tr("reviewsEmptyHint")}
          actions={
            <Button label={tr("openExplorer")} variant="secondary" size="sm" onClick={() => onOpenExplorer()} />
          }
        />
      </Card>
    );
  }

  const mode: DiffMode = activeReview ? (diffModes[activeReview.id] ?? "unified") : "unified";
  const comparisonDiff = activeReview?.contentDiff ?? "";
  const scope: DiffScope = activeReview
    ? (diffScopes[activeReview.id] ?? (comparisonDiff ? "content" : "frontmatter"))
    : "content";
  const patchText = activeReview
    ? scope === "content"
      ? (comparisonDiff || activeReview.diff || "")
      : (activeReview.diff || "")
    : "";
  const tags = activeReview?.comparison
    ? {
        added: activeReview.comparison.addedTags,
        removed: activeReview.comparison.removedTags,
        shared: activeReview.comparison.sharedTags,
      }
    : activeReview
      ? computeTagChanges(activeReview)
      : { added: [], removed: [], shared: [] };

  return (
    <VStack gap={3}>
      {error ? <Banner status="warning" title={tr("failed")} description={error} /> : null}
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text type="supporting" color="secondary">{tr("shortcuts")}</Text>
        <Badge variant="info" label={`${list.length} ${tr("pending")}`} />
      </HStack>

      <div className="vm-split-pane">
        <div className="vm-list-scroll" role="list" aria-label={tr("reviewQueue")}>
          {list.map((review) => {
            const selected = activeReview?.id === review.id;
            const isStaleItem = review.kind === "stale";
            const badgeLabel = isStaleItem
              ? tr(review.staleReason === "review_due" ? "reviewDueBadge" : "expiredBadge")
              : formatPercent(locale, review.confidence);
            const badgeVariant = isStaleItem && review.staleReason !== "review_due" ? "red" : "warning";
            return (
              <button
                key={review.id}
                type="button"
                className="vm-list-item"
                aria-current={selected ? "true" : undefined}
                onClick={() => onSelect(review.id)}
              >
                <div className="vm-list-item-head">
                  <span className="vm-truncate"><Text type="label" weight="semibold">{review.oldTitle || review.oldRel}</Text></span>
                  <Badge variant={badgeVariant} label={badgeLabel} />
                </div>
                <span className="vm-truncate"><Text type="code" size="sm" color="secondary">{review.oldRel}</Text></span>
                <span className="vm-truncate">
                  <Text type="supporting" color="secondary">
                    {isStaleItem
                      ? `${review.overdueDays ?? 0} ${tr("overdueDays")}`
                      : `→ ${review.newRel}`}
                  </Text>
                </span>
              </button>
            );
          })}
        </div>

        {activeReview && activeReview.kind === "stale" ? (
          <Card padding={4}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="start" wrap="wrap" gap={2}>
                <VStack gap={1}>
                  <Heading level={2}>{tr("staleReview")}</Heading>
                  <Button
                    label={activeReview.oldRel}
                    variant="ghost"
                    size="sm"
                    onClick={() => onOpenExplorer(activeReview.oldRel)}
                  />
                </VStack>
                <HStack gap={2} wrap="wrap">
                  <Badge
                    variant={activeReview.staleReason === "review_due" ? "warning" : "red"}
                    label={tr(activeReview.staleReason === "review_due" ? "reviewDueBadge" : "expiredBadge")}
                  />
                  {activeReview.validUntil ? (
                    <Badge variant="neutral" label={`${tr("validUntil")}: ${activeReview.validUntil}`} />
                  ) : null}
                  {activeReview.reviewAfter ? (
                    <Badge variant="neutral" label={`${tr("reviewAfter")}: ${activeReview.reviewAfter}`} />
                  ) : null}
                  {activeReview.verifiedAt ? (
                    <Badge variant="neutral" label={`${tr("verifiedAt")}: ${activeReview.verifiedAt}`} />
                  ) : null}
                  <Badge variant="info" label={`+${activeReview.overdueDays ?? 0} ${tr("overdueDays")}`} />
                </HStack>
              </HStack>

              <Divider />

              {activeReview.diff.trim() ? (
                <CodeDiff
                  source={{
                    patch: activeReview.diff,
                    path: activeReview.oldRel,
                    oldPath: activeReview.oldRel,
                  }}
                  viewMode={mode}
                  collapsible={false}
                />
              ) : (
                <EmptyState title={tr("noDiff")} isCompact />
              )}

              <Banner status="info" title={tr("staleApproveNote")} />

              <HStack hAlign="end" gap={2} wrap="wrap">
                <Button
                  label={tr("dismiss")}
                  variant="secondary"
                  size="sm"
                  isDisabled={mutating}
                  onClick={() => onDecide("dismiss", activeReview.id)}
                />
                <Button
                  label={tr("verifyAction")}
                  variant="primary"
                  size="sm"
                  isLoading={mutating}
                  isDisabled={mutating}
                  onClick={() => onDecide("approve", activeReview.id)}
                />
              </HStack>
            </VStack>
          </Card>
        ) : activeReview ? (
          <Card padding={4}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="start" wrap="wrap" gap={2}>
                <VStack gap={1}>
                  <Heading level={2}>{tr("changeSummary")}</Heading>
                  <HStack gap={2} wrap="wrap">
                    <Button
                      label={`${tr("oldLabel")}: ${activeReview.oldRel}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenExplorer(activeReview.oldRel)}
                    />
                    <Text color="secondary">→</Text>
                    <Button
                      label={`${tr("newLabel")}: ${activeReview.newRel}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenExplorer(activeReview.newRel)}
                    />
                  </HStack>
                </VStack>
                <HStack gap={2} wrap="wrap">
                  {(activeReview.reasons ?? []).map((reason, idx) => (
                    <Badge
                      key={`${reason.kind}-${idx}`}
                      variant="neutral"
                      label={reasonMap[reason.kind] ? tr(reasonMap[reason.kind]) : reason.kind}
                    />
                  ))}
                  <Badge variant="info" label={`${tr("confidence")} ${formatPercent(locale, activeReview.confidence)}`} />
                </HStack>
              </HStack>

              {(tags.added.length > 0 || tags.removed.length > 0) ? (
                <HStack gap={2} wrap="wrap" vAlign="center">
                  <Text type="supporting" color="secondary">{tr("tagChanges")}:</Text>
                  {tags.removed.map((t) => <Badge key={`rm-${t}`} variant="red" label={`− ${t}`} />)}
                  {tags.added.map((t) => <Badge key={`add-${t}`} variant="green" label={`+ ${t}`} />)}
                </HStack>
              ) : null}

              <Divider />

              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <SegmentedControl
                  label={tr("diffScope")}
                  size="sm"
                  value={scope}
                  onChange={(v) => onSetDiffScope(activeReview.id, v as DiffScope)}
                >
                  <SegmentedControlItem value="content" label={tr("documentDiff")} />
                  <SegmentedControlItem value="frontmatter" label={tr("frontmatterDiff")} />
                </SegmentedControl>
                <SegmentedControl
                  label={tr("diffMode")}
                  size="sm"
                  value={mode}
                  onChange={(v) => onSetDiffMode(activeReview.id, v as DiffMode)}
                >
                  <SegmentedControlItem value="unified" label={tr("unified")} />
                  <SegmentedControlItem value="split" label={tr("split")} />
                </SegmentedControl>
              </HStack>

              {patchText.trim() ? (
                <CodeDiff
                  source={{
                    patch: patchText,
                    path: activeReview.newRel,
                    oldPath: activeReview.oldRel,
                  }}
                  viewMode={mode}
                  collapsible={false}
                />
              ) : (
                <EmptyState title={tr("noDiff")} isCompact />
              )}

              <Banner status="info" title={tr("approveNote")} />

              <HStack hAlign="end" gap={2} wrap="wrap">
                <Button
                  label={tr("dismiss")}
                  variant="secondary"
                  size="sm"
                  isDisabled={mutating}
                  onClick={() => onDecide("dismiss", activeReview.id)}
                />
                <Button
                  label={tr("approve")}
                  variant="primary"
                  size="sm"
                  isLoading={mutating}
                  isDisabled={mutating}
                  onClick={() => onDecide("approve", activeReview.id)}
                />
              </HStack>
            </VStack>
          </Card>
        ) : null}
      </div>
    </VStack>
  );
}

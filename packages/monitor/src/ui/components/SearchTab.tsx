import React from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";
import type { Locale, SearchResponse } from "@blueheartsworkshop/vault-mem-core";
import { formatPercent, isStaleStatus, labelCategory, translate, type Label } from "../i18n.js";

type Props = {
  locale: Locale;
  query: string;
  limit: number;
  excludeSuperseded: boolean;
  loading?: boolean;
  error?: string;
  response?: SearchResponse;
  onQueryChange: (next: string) => void;
  onLimitChange: (next: number) => void;
  onExcludeChange: (next: boolean) => void;
  onSearch: () => void;
  onOpenPage: (rel: string) => void;
  onOpenReview: (reviewId: string) => void;
  // scoped search filters
  project: string;
  category: string;
  tag: string;
  since: string;
  onProjectChange: (next: string) => void;
  onCategoryChange: (next: string) => void;
  onTagChange: (next: string) => void;
  onSinceChange: (next: string) => void;
  onClearFilters: () => void;
};

function renderHighlighted(text: string, query: string): React.ReactNode {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (terms.length === 0) return text;
  const regex = new RegExp(`(${terms.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="vm-mark">{part}</mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

export function SearchTab({
  locale,
  query,
  limit,
  excludeSuperseded,
  loading,
  error,
  response,
  onQueryChange,
  onLimitChange,
  onExcludeChange,
  onSearch,
  onOpenPage,
  onOpenReview,
  project,
  category,
  tag,
  since,
  onProjectChange,
  onCategoryChange,
  onTagChange,
  onSinceChange,
  onClearFilters,
}: Props): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);
  const results = response?.results ?? [];
  const topScore = Math.max(0.0001, ...results.map((r) => r.score ?? 0));

  return (
    <VStack gap={3}>
      <Card padding={4}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearch();
          }}
        >
          <VStack gap={3}>
            <div className="vm-search-row">
              <div className="vm-search-input">
                <TextInput
                  label={tr("query")}
                  isLabelHidden
                  type="search"
                  hasClear
                  placeholder={tr("searchPlaceholder")}
                  value={query}
                  onChange={onQueryChange}
                />
              </div>
              <HStack gap={2} vAlign="center">
                <Selector
                  label={tr("resultLimit")}
                  isLabelHidden
                  size="sm"
                  value={String(limit)}
                  onChange={(v) => onLimitChange(Number(v ?? 8))}
                  options={[
                    { value: "5", label: "5" },
                    { value: "8", label: "8" },
                    { value: "12", label: "12" },
                    { value: "20", label: "20" },
                  ]}
                />
                <Button
                  type="submit"
                  label={tr("search")}
                  variant="primary"
                  size="md"
                  isLoading={loading}
                  isDisabled={!query.trim()}
                />
              </HStack>
            </div>
            <Switch
              label={tr("exclude")}
              size="sm"
              value={excludeSuperseded}
              onChange={onExcludeChange}
            />

            <HStack wrap="wrap" gap={2} vAlign="end">
              <Selector
                label={tr("category")}
                isLabelHidden
                size="sm"
                value={category}
                onChange={(v) => onCategoryChange(v ?? "")}
                options={[
                  { value: "", label: tr("allCategories") },
                  { value: "howto", label: labelCategory(locale, "howto") },
                  { value: "concepts", label: labelCategory(locale, "concepts") },
                  { value: "projects", label: labelCategory(locale, "projects") },
                  { value: "decisions", label: labelCategory(locale, "decisions") },
                  { value: "queries", label: labelCategory(locale, "queries") },
                  { value: "other", label: labelCategory(locale, "other") },
                ]}
              />
              <TextInput
                label={tr("project")}
                isLabelHidden
                size="sm"
                value={project}
                onChange={onProjectChange}
                placeholder={tr("projectPlaceholder")}
                hasClear
              />
              <TextInput
                label={tr("tag")}
                isLabelHidden
                size="sm"
                value={tag}
                onChange={onTagChange}
                placeholder={tr("tagPlaceholder")}
                hasClear
              />
              <TextInput
                label={tr("since")}
                isLabelHidden
                size="sm"
                value={since}
                onChange={onSinceChange}
                placeholder={tr("sincePlaceholder")}
                hasClear
              />
              {(project || category || tag || since) ? (
                <Button
                  label={tr("clearFilters")}
                  variant="ghost"
                  size="sm"
                  onClick={onClearFilters}
                />
              ) : null}
            </HStack>
          </VStack>
        </form>
      </Card>

      {error ? <Banner status="error" title={tr("failed")} description={error} /> : null}

      {!response && !loading && !error ? (
        <Card padding={5}>
          <EmptyState title={tr("searchInspector")} description={tr("searchHint")} />
        </Card>
      ) : null}

      {response ? (
        <VStack gap={3}>
          <HStack gap={2} wrap="wrap" vAlign="center">
            <Badge variant="info" label={response.mode === "hybrid" ? tr("hybrid") : tr("keyword")} />
            {response.reranked && <Badge variant="info" label={tr("reranked")} />}
            <Badge variant="neutral" label={`${results.length} ${tr("results")}`} />
            <Text type="supporting" color="secondary">
              {tr("hits")}: {response.keywordHits}
              {response.mode === "hybrid" && response.bestSimilarity > 0
                ? ` · ${tr("similarity")}: ${formatPercent(locale, response.bestSimilarity)}`
                : ""}
            </Text>
          </HStack>

          {response.weak ? (
            <Banner status="warning" title={tr("weak")} />
          ) : null}

          {results.length === 0 ? (
            <Card padding={4}><EmptyState title={tr("noResults")} isCompact /></Card>
          ) : (
            <VStack gap={2}>
              {results.map((item) => {
                const stale = item.status ? isStaleStatus(item.status) : false;
                const pendingNotices = !stale && item.pendingSupersede ? item.pendingSupersede : [];
                const relScore = Math.min(100, Math.round(((item.score ?? 0) / topScore) * 100));
                return (
                  <Card key={`${item.rel}-${item.heading}`} padding={3}>
                    <VStack gap={2}>
                      <HStack hAlign="between" vAlign="start" wrap="wrap" gap={2}>
                        <VStack gap={0.5}>
                          <Heading level={3}>{renderHighlighted(item.title || item.rel, query)}</Heading>
                          <Text type="code" size="sm" color="secondary">{item.rel}</Text>
                        </VStack>
                        <HStack gap={2} wrap="wrap">
                          {item.category ? <Badge variant="neutral" label={labelCategory(locale, item.category)} /> : null}
                          {item.project ? <Badge variant="neutral" label={item.project} /> : null}
                          {item.updatedAt ? (
                            <Text type="supporting" color="secondary">{item.updatedAt}</Text>
                          ) : null}
                          {item.heading ? <Badge variant="neutral" label={item.heading} /> : null}
                          {item.followedFrom ? <Badge variant="info" label={tr("replacesBadge")} /> : null}
                          {stale ? <Badge variant="warning" label={tr("supersededBadge")} /> : null}
                          {pendingNotices.length > 0 ? (
                            <Badge variant="warning" label={tr("pendingSupersedeBadge")} />
                          ) : null}
                          <Badge variant="info" label={`${relScore}%`} />
                        </HStack>
                      </HStack>
                      {stale && item.supersededBy ? (
                        <HStack gap={1} wrap="wrap" vAlign="center">
                          <Text size="sm" color="secondary">{tr("replacedBy")}:</Text>
                          <button
                            type="button"
                            className="vm-kpi-link vm-mono vm-wrap"
                            onClick={() => onOpenPage(item.supersededBy)}
                          >
                            {item.supersededBy}
                          </button>
                        </HStack>
                      ) : null}
                      {pendingNotices.length > 0 ? (
                        <Banner status="warning" title={tr("possiblySupersededHint")} collapsible={false}>
                          <VStack gap={2}>
                            {pendingNotices.map((notice) => (
                              <HStack key={`${notice.reviewId}-${notice.newRel}`} gap={2} wrap="wrap" vAlign="center">
                                <button
                                  type="button"
                                  className="vm-kpi-link vm-mono vm-wrap"
                                  onClick={() => onOpenPage(notice.newRel)}
                                >
                                  {notice.newTitle ? `${notice.newTitle} (${notice.newRel})` : notice.newRel}
                                </button>
                                {notice.confidence !== undefined ? (
                                  <Badge variant="warning" label={formatPercent(locale, notice.confidence)} />
                                ) : null}
                                {notice.reviewId ? (
                                  <Button
                                    label={tr("openReview")}
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => onOpenReview(notice.reviewId)}
                                  />
                                ) : null}
                              </HStack>
                            ))}
                          </VStack>
                        </Banner>
                      ) : null}
                      {item.text ? (
                        <Text size="sm" color="secondary">{renderHighlighted(item.text, query)}</Text>
                      ) : null}
                      <HStack hAlign="end">
                        <Button
                          label={tr("explorer")}
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenPage(item.rel)}
                        />
                      </HStack>
                    </VStack>
                  </Card>
                );
              })}
            </VStack>
          )}
        </VStack>
      ) : null}
    </VStack>
  );
}

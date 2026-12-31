import React from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { ChainNodeHealth, Locale, ProviderHealth } from "@blueheartsworkshop/vault-mem-core";
import type { VaultMonitorStatus } from "../../status.js";
import { formatPercent, formatTime, labelCategory, translate, type Label } from "../i18n.js";

export type QuickAction = "sync" | "index" | "lint" | "nightly";
export type ActionResult = { ok: boolean; busy?: boolean; message: string };

const CATEGORY_COLORS = ["#2563eb", "#7c3aed", "#0d9488", "#d97706", "#db2777", "#64748b"];

type Props = {
  locale: Locale;
  status?: VaultMonitorStatus;
  statusError: string;
  runningAction?: QuickAction;
  lastAction?: { name: QuickAction; result?: ActionResult };
  onRunAction: (name: QuickAction) => void;
  onOpenExplorer: (filter: string, category?: string) => void;
  onOpenReviews: () => void;
  onOpenActivity: () => void;
};

function ProviderRow({
  locale,
  label,
  provider,
  model,
}: {
  locale: Locale;
  label: string;
  provider: ProviderHealth | ChainNodeHealth | null;
  model: string | null;
}): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);
  const variant = !provider
    ? "neutral"
    : provider.online && provider.modelReachable
      ? "success"
      : provider.online && !provider.modelReachable
        ? "warning"
        : "error";
  const stateLabel = !provider
    ? tr("disabled")
    : provider.online && provider.modelReachable
      ? tr("online")
      : provider.online && !provider.modelReachable
        ? tr("modelMissing")
        : tr("offline");

  return (
    <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
      <HStack gap={2} vAlign="center">
        <StatusDot variant={variant} label={`${label}: ${stateLabel}`} />
        <Text type="label" weight="medium">{label}</Text>
        {model ? <Text type="code" size="sm" color="secondary">{model}</Text> : null}
      </HStack>
      <Badge variant={variant === "error" ? "error" : variant} label={stateLabel} />
    </HStack>
  );
}

export function OverviewTab({
  locale,
  status,
  statusError,
  runningAction,
  lastAction,
  onRunAction,
  onOpenExplorer,
  onOpenReviews,
  onOpenActivity,
}: Props): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);

  if (!status) {
    return statusError ? (
      <Banner status="error" title={tr("statusFailed")} description={statusError} />
    ) : (
      <Card padding={4}>
        <Text color="secondary">{tr("loading")}</Text>
      </Card>
    );
  }

  const activePages = Math.max(0, status.vault.wikiTotal - status.vault.superseded);
  const coverage = status.vault.wikiTotal > 0 ? status.searchDb.pages / status.vault.wikiTotal : 1;
  const categories = Object.entries(status.vault.categories ?? {}).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...categories.map(([, c]) => c));
  const uncompiledTotal = status.vault.uncompiledCount + status.vault.pendingTurns;
  const llmChain = status.llm.chain ?? [];

  const actions: Array<{ name: QuickAction; label: string }> = [
    { name: "sync", label: tr("sync") },
    { name: "index", label: tr("index") },
    { name: "lint", label: tr("lint") },
    { name: "nightly", label: tr("nightly") },
  ];

  return (
    <VStack gap={3}>
      {statusError ? <Banner status="warning" title={tr("statusFailed")} description={statusError} /> : null}

      <div className="vm-kpi-grid">
        <Card padding={3}>
          <VStack gap={1} hAlign="start">
            <Text type="supporting" color="secondary">{tr("pages")}</Text>
            <Heading level={2}>{activePages}</Heading>
            <button
              type="button"
              className="vm-kpi-link"
              onClick={() => onOpenExplorer("superseded")}
            >
              {status.vault.superseded} {tr("superseded")}
            </button>
          </VStack>
        </Card>

        <Card padding={3}>
          <VStack gap={1} hAlign="start">
            <Text type="supporting" color="secondary">{tr("pending")}</Text>
            <Heading level={2}>{status.pendingReviews}</Heading>
            <button
              type="button"
              className="vm-kpi-link"
              onClick={onOpenReviews}
            >
              {status.pendingReviews > 0 ? tr("attention") : tr("healthy")}
            </button>
          </VStack>
        </Card>

        <Card padding={3}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">{tr("uncompiled")}</Text>
            <Heading level={2}>{uncompiledTotal}</Heading>
            <Text type="supporting" color="secondary">
              {tr("rawSources")}: {status.vault.uncompiledCount} · {tr("pendingTurns")}: {status.vault.pendingTurns}
            </Text>
          </VStack>
        </Card>

        <Card padding={3}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">{tr("searchDb")}</Text>
            <Heading level={2}>{formatPercent(locale, Math.min(1, coverage))}</Heading>
            <Text type="supporting" color="secondary">
              {status.searchDb.pages} / {status.vault.wikiTotal}
            </Text>
          </VStack>
        </Card>
      </div>

      <div className="vm-two-col">
        <Card padding={4}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center">
              <Heading level={3}>{tr("health")}</Heading>
              <Badge
                variant={status.health === "ok" ? "success" : status.health === "warn" ? "warning" : "error"}
                label={status.health === "ok" ? tr("healthy") : status.health === "warn" ? tr("degraded") : tr("attention")}
              />
            </HStack>
            <Divider />
            <VStack gap={2}>
              {llmChain.length > 0 ? (
                llmChain.map((entry, idx) => (
                  <ProviderRow
                    key={entry.id || `${entry.url}-${idx}`}
                    locale={locale}
                    label={entry.role === "primary" ? tr("primary") : `${tr("fallback")} ${idx}`}
                    provider={entry}
                    model={entry.model}
                  />
                ))
              ) : (
                <ProviderRow
                  locale={locale}
                  label={tr("primary")}
                  provider={status.llm}
                  model={status.models.llm}
                />
              )}
              <ProviderRow
                locale={locale}
                label={tr("embed")}
                provider={status.embed}
                model={status.models.embed}
              />
            </VStack>
            <Divider />
            <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
              <HStack gap={2} vAlign="center">
                <Text type="supporting" color="secondary">{tr("scheduler")}</Text>
                <Badge
                  variant={status.scheduler.loaded ? "success" : "warning"}
                  label={status.scheduler.loaded ? tr("scheduled") : tr("unscheduled")}
                />
              </HStack>
              <HStack gap={2} vAlign="center">
                <Text type="supporting" color="secondary">{tr("lock")}</Text>
                <Badge
                  variant={status.jobLock.stale ? "error" : status.jobLock.active ? "info" : "neutral"}
                  label={status.jobLock.stale ? tr("staleLock") : status.jobLock.active ? tr("running") : tr("idle")}
                />
              </HStack>
            </HStack>
          </VStack>
        </Card>

        <Card padding={4}>
          <VStack gap={3}>
            <HStack hAlign="between" vAlign="center">
              <Heading level={3}>{tr("distribution")}</Heading>
              <Text type="supporting" color="secondary">{status.vault.wikiTotal} {tr("pages")}</Text>
            </HStack>
            <Divider />
            {categories.length === 0 ? (
              <Text color="secondary">{tr("none")}</Text>
            ) : (
              <VStack gap={1}>
                {categories.map(([cat, count], idx) => (
                  <button
                    key={cat}
                    type="button"
                    className="vm-dist-btn"
                    onClick={() => onOpenExplorer("all", cat)}
                  >
                    <Text type="label" size="sm">{labelCategory(locale, cat)}</Text>
                    <span className="vm-bar-track">
                      <span
                        className="vm-bar-fill"
                        style={{
                          width: `${Math.max(4, Math.round((count / maxCat) * 100))}%`,
                          background: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
                        }}
                      />
                    </span>
                    <Text type="supporting" color="secondary" hasTabularNumbers>{count}</Text>
                  </button>
                ))}
              </VStack>
            )}
          </VStack>
        </Card>
      </div>

      <Card padding={4}>
        <VStack gap={3}>
          <Heading level={3}>{tr("knowledgeGaps")}</Heading>
          {status.knowledgeGaps?.totalQueries > 0 ? (
            <>
              <HStack gap={2} wrap="wrap">
                <Badge variant="info" label={`${tr("gapQueries")}: ${status.knowledgeGaps.totalQueries}`} />
                <Badge variant="warning" label={`${tr("gapZeroHits")}: ${status.knowledgeGaps.zeroHitQueries}`} />
                <Badge variant="warning" label={`${tr("gapWeakHits")}: ${status.knowledgeGaps.weakQueries}`} />
              </HStack>
              {status.knowledgeGaps.topGaps.map((gap) => (
                <VStack key={gap.queryNorm} gap={2}>
                  <Divider />
                  <HStack gap={2} wrap="wrap" hAlign="between" vAlign="center">
                    <Text>{gap.query}</Text>
                    <HStack gap={2} wrap="wrap" vAlign="center">
                      <Badge variant="info" label={`${tr("gapCount")}: ${gap.count}`} />
                      {gap.zeroHits > 0 && <Badge variant="warning" label={`${tr("gapZeroHits")}: ${gap.zeroHits}`} />}
                      {gap.weakHits > 0 && <Badge variant="warning" label={`${tr("gapWeakHits")}: ${gap.weakHits}`} />}
                      <Text type="supporting" color="secondary">
                        <time dateTime={gap.lastSeen}>{formatTime(locale, gap.lastSeen)}</time>
                      </Text>
                    </HStack>
                  </HStack>
                </VStack>
              ))}
            </>
          ) : <Text color="secondary">{tr("noKnowledgeGaps")}</Text>}
        </VStack>
      </Card>

      <Card padding={4}>
        <VStack gap={3}>
          <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
            <Heading level={3}>{tr("quickActions")}</Heading>
            {lastAction?.result ? (
              <Button label={tr("showOutput")} variant="ghost" size="sm" onClick={onOpenActivity} />
            ) : null}
          </HStack>
          <HStack gap={2} wrap="wrap">
            {actions.map((action) => (
              <Button
                key={action.name}
                label={action.label}
                variant={action.name === "sync" ? "primary" : "secondary"}
                size="sm"
                isLoading={runningAction === action.name}
                isDisabled={Boolean(runningAction)}
                onClick={() => onRunAction(action.name)}
              />
            ))}
          </HStack>
          {lastAction?.result ? (
            <Banner
              status={lastAction.result.ok ? "success" : lastAction.result.busy ? "warning" : "error"}
              title={`${tr(lastAction.name)} — ${lastAction.result.ok ? tr("done") : lastAction.result.busy ? tr("busy") : tr("failed")}`}
              description={lastAction.result.message.slice(0, 240)}
            />
          ) : null}
        </VStack>
      </Card>
    </VStack>
  );
}

import React from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Locale } from "@blueheartsworkshop/vault-mem-core";
import type { VaultMonitorStatus } from "../../status.js";
import { formatTime, translate, type Label } from "../i18n.js";
import type { ActionResult, QuickAction } from "./OverviewTab.js";

type Props = {
  locale: Locale;
  status?: VaultMonitorStatus;
  lastAction?: { name: QuickAction; result?: ActionResult };
};

export function ActivityTab({ locale, status, lastAction }: Props): React.ReactElement {
  const tr = (k: Label) => translate(locale, k);
  const events = status?.events ?? [];

  return (
    <VStack gap={3}>
      <Card padding={4}>
        <VStack gap={3}>
          <Heading level={2}>{tr("actionOutput")}</Heading>
          {lastAction?.result ? (
            <>
              <Banner
                status={lastAction.result.ok ? "success" : lastAction.result.busy ? "warning" : "error"}
                title={`${tr(lastAction.name)} — ${lastAction.result.ok ? tr("done") : lastAction.result.busy ? tr("busy") : tr("failed")}`}
              />
              <pre className="vm-pre">{lastAction.result.message}</pre>
            </>
          ) : (
            <Text color="secondary">{tr("noOutput")}</Text>
          )}
        </VStack>
      </Card>

      <Card padding={4}>
        <VStack gap={3}>
          <Heading level={2}>{tr("pipeline")}</Heading>
          <Divider />
          {events.length === 0 ? (
            <EmptyState title={tr("noEvents")} isCompact />
          ) : (
            <VStack gap={2}>
              {events.map((ev, idx) => {
                const variant = ev.level === "error" ? "error" : ev.level === "warn" ? "warning" : "success";
                const label = ev.level === "error" ? tr("error") : ev.level === "warn" ? tr("warn") : tr("ok");
                return (
                  <div key={`${ev.timestamp}-${ev.job}-${idx}`} className="vm-activity-row">
                    <VStack gap={0.5}>
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        <Badge variant={variant} label={label} />
                        <Text type="label" weight="semibold">{ev.job}</Text>
                      </HStack>
                      <Text size="sm" color="secondary" className="vm-wrap">{ev.message}</Text>
                    </VStack>
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {formatTime(locale, ev.timestamp)}
                    </Text>
                  </div>
                );
              })}
            </VStack>
          )}
        </VStack>
      </Card>
    </VStack>
  );
}

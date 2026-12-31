import path from "node:path";
import {
  acquireJobLock,
  ALLOWED_MONITOR_ACTIONS,
  createEmbedProvider,
  createRerankFn,
  expandTilde,
  getVaultStatus as getCoreVaultStatus,
  lint,
  loadConfig,
  readJobLock,
  runNightly,
  search,
  sync,
  type ConfigOverrides,
  type MonitorAction,
  type SearchResponse,
  type VaultMemConfig,
  type VaultStatusSnapshot,
} from "@blueheartsworkshop/vault-mem-core";
import { canUseCliBridge, cliGetStatus, cliRunAction, cliSearch, type SearchFilterOptions } from "./cli-bridge.js";

export {
  ALLOWED_MONITOR_ACTIONS,
  formatLocalTime,
  formatMarkdownSummary,
  type MonitorAction,
  type VaultMonitorGitStatus,
  type VaultMonitorStats,
  type VaultMonitorStatus,
  type VaultStatusSnapshot,
} from "@blueheartsworkshop/vault-mem-core";

export function getVaultStatus(overrides?: ConfigOverrides): Promise<VaultStatusSnapshot> {
  return canUseCliBridge(overrides) ? cliGetStatus(overrides) : getCoreVaultStatus(overrides);
}

export async function runMonitorAction(
  action: string,
  overrides?: ConfigOverrides,
): Promise<{ ok: boolean; busy?: boolean; action: string; message: string }> {
  if (!ALLOWED_MONITOR_ACTIONS.has(action)) {
    return {
      ok: false,
      action,
      message: `Action not allowed: ${action}`,
    };
  }
  if (canUseCliBridge(overrides)) return cliRunAction(action as MonitorAction, overrides);
  const rawCfg = loadConfig(overrides);
  const vaultPath = path.resolve(expandTilde(rawCfg.vault));
  const cfg: VaultMemConfig = { ...rawCfg, vault: vaultPath };

  const lock = readJobLock(vaultPath);
  if (lock.active) {
    return {
      ok: false,
      busy: true,
      action,
      message: `Another job (${lock.command}, PID ${lock.pid}, ${lock.elapsedSec}s) is already running.`,
    };
  }

  if (action === "sync" || action === "index" || action === "lint") {
    const acquired = acquireJobLock(vaultPath, action);
    if (!acquired) {
      const current = readJobLock(vaultPath);
      return {
        ok: false,
        busy: true,
        action,
        message: current.active
          ? `Another job (${current.command}, PID ${current.pid}, ${current.elapsedSec}s) is already running.`
          : "Another vault-mem job is already running.",
      };
    }
    try {
      if (action === "lint") {
        const rep = lint(cfg, { writeReport: true });
        return {
          ok: true,
          action,
          message: `lint done (${rep.totalPages} pages, ${rep.brokenLinks.length} broken, ${rep.orphanPages.length} orphans, ${rep.expiredNotes.length} expired/due)`,
        };
      }
      const res = await sync(cfg);
      if (res.git.error) {
        return {
          ok: false,
          action,
          message: res.git.error,
        };
      }
      return {
        ok: true,
        action,
        message: `${action} done (${res.index.total} pages, ${res.index.indexed} indexed, ${res.index.totalChunks} chunks)`,
      };
    } finally {
      acquired.release();
    }
  }

  const nightlyRes = await runNightly(cfg);
  return {
    ok: nightlyRes.ok,
    ...(nightlyRes.busy ? { busy: true } : {}),
    action,
    message: nightlyRes.message,
  };
}

export async function searchMonitorVault(
  query: string,
  k = 5,
  overrides?: ConfigOverrides,
  includeSuperseded = true,
  filters?: SearchFilterOptions,
): Promise<{ ok: boolean; query: string; response?: SearchResponse; error?: string } & Partial<SearchResponse>> {
  const q = String(query || "").trim();
  if (!q) return { ok: false, query: "", error: "Query is required." };
  if (canUseCliBridge(overrides)) return cliSearch(q, k, overrides, includeSuperseded, filters);
  const rawCfg = loadConfig(overrides);
  const vaultPath = path.resolve(expandTilde(rawCfg.vault));
  const cfg: VaultMemConfig = { ...rawCfg, vault: vaultPath };
  const embedProvider = createEmbedProvider(cfg);

  try {
    const rerankFn = createRerankFn(cfg);
    const response = await search(vaultPath, q, {
      k: Math.max(1, Math.min(20, Math.round(k))),
      includeSuperseded,
      project: filters?.project?.trim() || undefined,
      category: filters?.category?.trim() || undefined,
      tag: filters?.tag?.trim() || undefined,
      since: filters?.since?.trim() || undefined,
      recencyDecay: cfg.search?.recencyDecay,
      tokenizer: cfg.tokenizer,
      minSimilarity: cfg.embed.minSimilarity,
      rerank: rerankFn ? { enabled: true, topN: cfg.search.rerank.topN, rerankFn } : undefined,
      embed: embedProvider
        ? {
            enabled: true,
            model: embedProvider.model,
            embedFn: (inputs) => embedProvider.embed(inputs),
          }
        : undefined,
    });
    return { ok: true, query: q, response, ...response };
  } catch (err) {
    return {
      ok: false,
      query: q,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

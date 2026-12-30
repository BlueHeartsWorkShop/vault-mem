import path from "node:path";
import {
  acquireJobLock,
  approveReview,
  buildIndex,
  createEmbedProvider,
  dismissReview,
  expandTilde,
  listPendingReviews,
  listVaultPages,
  loadConfig,
  readVaultPage,
  rebuildIndex,
  restorePage,
  supersedePage,
  type ConfigOverrides,
  type VaultMemConfig,
} from "@blueheartsworkshop/vault-mem-core";

import {
  canUseCliBridge,
  cliDecideReview,
  cliListPages,
  cliListReviews,
  cliReadPage,
  cliRestorePage,
  cliSupersedePage,
} from "./cli-bridge.js";

function loadMonitorConfig(overrides?: ConfigOverrides): VaultMemConfig {
  const cfg = loadConfig(overrides);
  return { ...cfg, vault: path.resolve(expandTilde(cfg.vault)) };
}

export function requiredString(value: unknown, key: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required.`);
  return value.trim();
}

export async function listMonitorReviews(overrides?: ConfigOverrides) {
  return canUseCliBridge(overrides)
    ? cliListReviews(overrides)
    : { reviews: listPendingReviews(loadMonitorConfig(overrides)) };
}

export async function listMonitorPages(overrides?: ConfigOverrides) {
  return canUseCliBridge(overrides)
    ? cliListPages(overrides)
    : { pages: listVaultPages(loadMonitorConfig(overrides)) };
}

export async function readMonitorPage(rel: string, overrides?: ConfigOverrides) {
  return canUseCliBridge(overrides)
    ? cliReadPage(rel, overrides)
    : readVaultPage(loadMonitorConfig(overrides), rel);
}

export async function restoreMonitorPage(rel: string, overrides?: ConfigOverrides) {
  return canUseCliBridge(overrides)
    ? cliRestorePage(rel, overrides)
    : { ok: true, page: await restorePage(loadMonitorConfig(overrides), rel) };
}

export async function decideReview(action: "approve" | "dismiss", id: string, overrides?: ConfigOverrides) {
  if (canUseCliBridge(overrides)) return cliDecideReview(action, id, overrides);
  const cfg = loadMonitorConfig(overrides);
  if (action === "approve") {
    const result = await approveReview(cfg, id);
    if (!result.ok) throw new Error(result.error ?? "Review approval failed.");
    return { ok: true, review: result.review };
  }
  const result = dismissReview(cfg, id);
  if (!result.ok) throw new Error(result.error ?? "Review dismissal failed.");
  return { ok: true, dismissed: result };
}

export async function supersedeMonitorPage(rel: string, by?: string, overrides?: ConfigOverrides) {
  if (canUseCliBridge(overrides)) return cliSupersedePage(rel, by, overrides);
  const cfg = loadMonitorConfig(overrides);
  const reviewLock = acquireJobLock(cfg.vault, "supersede", "review");
  if (!reviewLock) throw new Error("Another vault-mem review operation is already running.");
  let jobLock: ReturnType<typeof acquireJobLock> = null;
  try {
    jobLock = acquireJobLock(cfg.vault, "supersede");
    if (!jobLock) throw new Error("Another vault-mem job is already running.");
    const result = supersedePage(cfg, rel, by);
    if (!result.ok) throw new Error(result.error);
    rebuildIndex(cfg);
    const provider = createEmbedProvider(cfg);
    await buildIndex(cfg.vault, {
      tokenizer: cfg.tokenizer,
      embed: provider
        ? { enabled: true, model: provider.model, embedFn: (inputs) => provider.embed(inputs) }
        : undefined,
    });
    return result;
  } finally {
    jobLock?.release();
    reviewLock.release();
  }
}

export function knowledgeError(error: unknown): { status: number; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "VAULT_MEM_CLI_NOT_FOUND") return { status: 400, message };
  if (code === "ENOENT" || /^(?:Pending review|File) not found:/.test(message)) {
    return { status: 404, message: message.startsWith("Pending") ? "Review not found." : "Page not found." };
  }
  if (/^(?:Invalid wiki path|Path escapes vault|Path is a symbolic link|Vault is a symbolic link)/.test(message)
      || ["EISDIR", "ENOTDIR"].includes(code ?? "")) {
    return { status: 400, message: "Invalid wiki path." };
  }
  return { status: 400, message: code ? "Vault operation failed." : message };
}

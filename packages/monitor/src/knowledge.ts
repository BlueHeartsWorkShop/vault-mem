import path from "node:path";
import {
  acquireJobLock,
  approveReview,
  buildIndex,
  createEmbedProvider,
  dismissReview,
  expandTilde,
  loadConfig,
  rebuildIndex,
  supersedePage,
  type VaultMemConfig,
} from "@blueheartsworkshop/vault-mem-core";

export function loadMonitorConfig(overrides?: Parameters<typeof loadConfig>[0]): VaultMemConfig {
  const cfg = loadConfig(overrides);
  return { ...cfg, vault: path.resolve(expandTilde(cfg.vault)) };
}

export function requiredString(value: unknown, key: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} is required.`);
  return value.trim();
}

export async function decideReview(cfg: VaultMemConfig, action: "approve" | "dismiss", id: string) {
  if (action === "approve") {
    const result = await approveReview(cfg, id);
    if (!result.ok) throw new Error(result.error ?? "Review approval failed.");
    return { ok: true, review: result.review };
  }
  const result = dismissReview(cfg, id);
  if (!result.ok) throw new Error(result.error ?? "Review dismissal failed.");
  return { ok: true, dismissed: result };
}

export async function supersedeMonitorPage(cfg: VaultMemConfig, rel: string, by?: string) {
  const lock = acquireJobLock(cfg.vault, "supersede", "review");
  if (!lock) throw new Error("Another vault-mem review operation is already running.");
  try {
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
    lock.release();
  }
}

export function knowledgeError(error: unknown): { status: number; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || /^(?:Pending review|File) not found:/.test(message)) {
    return { status: 404, message: message.startsWith("Pending") ? "Review not found." : "Page not found." };
  }
  if (/^(?:Invalid wiki path|Path escapes vault|Path is a symbolic link|Vault is a symbolic link)/.test(message)
      || ["EISDIR", "ENOTDIR"].includes(code ?? "")) {
    return { status: 400, message: "Invalid wiki path." };
  }
  return { status: 400, message: code ? "Vault operation failed." : message };
}

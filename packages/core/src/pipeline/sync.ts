import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { createEmbedProvider, type EmbedProvider } from "../providers/index.js";
import { buildIndex, type BuildIndexResult } from "../search.js";
import { redact, isIgnored, loadIgnorePatterns } from "../redact.js";
import { assertInsideVault } from "../vault.js";
import { recordEvent } from "./events.js";
import { collectPendingTurns } from "./promote.js";

export function gitCommit(
  cfg: VaultMemConfig,
  message: string,
): { committed: boolean; pushed: boolean; error?: string } {
  if (!fs.existsSync(path.join(cfg.vault, ".git"))) {
    return { committed: false, pushed: false };
  }
  const ignorePatterns = loadIgnorePatterns(cfg.vault);
  let committed = false;
  try {
    // Stage only non-ignored vault files, respecting .vaultmemignore
    const rawStatus = execFileSync(
      "git",
      ["-C", cfg.vault, "status", "--porcelain", "-z", "-uall"],
      { encoding: "utf8" },
    );
    const entries = rawStatus.split("\0").filter(Boolean);
    const toStage: string[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.length < 4) continue;
      const xy = entry.slice(0, 2);
      const filePath = entry.slice(3);
      if (xy.includes("R") || xy.includes("C")) {
        // Rename/copy in -z format is followed by the original path entry
        i++;
      }
      const rel = filePath.split(path.sep).join("/");
      if (rel === ".vault-mem/backups" || rel.startsWith(".vault-mem/backups/")) continue;
      if (!isIgnored(rel, ignorePatterns)) {
        toStage.push(filePath);
      }
    }
    if (toStage.length > 0) {
      execFileSync("git", ["-C", cfg.vault, "--literal-pathspecs", "add", "--", ...toStage], { stdio: "ignore" });
      const staged = execFileSync(
        "git",
        ["-C", cfg.vault, "--literal-pathspecs", "diff", "--cached", "--name-only", "--", ...toStage],
        { encoding: "utf8" },
      ).trim();
      if (staged) {
        execFileSync("git", ["-C", cfg.vault, "--literal-pathspecs", "commit", "-q", "-m", message, "--", ...toStage], {
          stdio: "ignore",
        });
        committed = true;
      }
    }
    let pushed = false;
    if (cfg.pipeline.gitAutoPush) {
      execFileSync("git", ["-C", cfg.vault, "push", "-q"], { stdio: "ignore" });
      pushed = true;
    }
    return { committed, pushed };
  } catch (err) {
    return {
      committed,
      pushed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function exportRecentSnapshot(cfg: VaultMemConfig): string {
  const turns = collectPendingTurns(cfg).slice(0, 20);
  const lines = [
    "# Recent Sessions Snapshot",
    "",
    `Updated: ${new Date().toISOString()}`,
    "",
  ];
  if (turns.length === 0) {
    lines.push("No pending session turns.");
  } else {
    for (const t of turns) {
      const snippet = redact(t.userText).replace(/\s+/g, " ").slice(0, 140);
      lines.push(`- [${redact(t.project)}] ${t.timestamp.slice(0, 16)} (${t.source}) — ${snippet}`);
    }
  }
  const content = `${lines.join("\n")}\n`;
  fs.writeFileSync(assertInsideVault(cfg.vault, path.join(cfg.vault, "recent-mem.md")), content, "utf8");
  return content;
}

export interface SyncOptions {
  embedProvider?: EmbedProvider | null;
}

export interface SyncResult {
  index: BuildIndexResult;
  git: { committed: boolean; pushed: boolean; error?: string };
}

export async function sync(
  cfg: VaultMemConfig,
  options: SyncOptions = {},
): Promise<SyncResult> {
  exportRecentSnapshot(cfg);
  const provider =
    options.embedProvider !== undefined
      ? options.embedProvider
      : createEmbedProvider(cfg);

  const indexResult = await buildIndex(cfg.vault, {
    tokenizer: cfg.tokenizer,
    embed: provider
      ? {
          enabled: true,
          model: provider.model,
          embedFn: (inputs) => provider.embed(inputs),
        }
      : { enabled: false, model: "" },
    onLog: (message) =>
      recordEvent(cfg.vault, { level: "info", job: "sync", message }),
  });

  const git = cfg.pipeline.gitAutoCommit
    ? gitCommit(cfg, "sync: update vault snapshot and index")
    : { committed: false, pushed: false };

  recordEvent(cfg.vault, {
    level: git.error ? "error" : "info",
    job: "sync",
    message: git.error ?? `sync completed (${indexResult.total} pages, ${indexResult.indexed} indexed, ${indexResult.totalChunks} chunks)`,
    data: { ...indexResult },
  });

  return { index: indexResult, git };
}

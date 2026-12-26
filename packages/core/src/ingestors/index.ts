import type { VaultMemConfig } from "../config.js";
import { AntigravityIngestor } from "./antigravity.js";
import { ClaudeCodeIngestor } from "./claude-code.js";
import { MarkdownDirIngestor } from "./markdown.js";
import type { Ingestor } from "./types.js";

export * from "./types.js";
export * from "./claude-code.js";
export * from "./antigravity.js";
export * from "./markdown.js";

export function createIngestors(cfg: VaultMemConfig): Ingestor[] {
  const list: Ingestor[] = [];
  if (cfg.ingestors.claudeCode) list.push(new ClaudeCodeIngestor());
  if (cfg.ingestors.antigravity) list.push(new AntigravityIngestor());
  if (cfg.ingestors.markdownDirs.length > 0) {
    list.push(new MarkdownDirIngestor(cfg.ingestors.markdownDirs));
  }
  return list;
}

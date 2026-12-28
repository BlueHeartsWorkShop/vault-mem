import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { getMessages } from "../i18n/index.js";
import { loadIgnorePatterns } from "../redact.js";
import { assertInsideVault, parseFrontmatter, walkMarkdown, writeAtomically } from "../vault.js";

export function rebuildIndex(cfg: VaultMemConfig): string {
  const msg = getMessages(cfg.locale);
  const ignore = loadIgnorePatterns(cfg.vault);
  const wikiFiles = walkMarkdown(path.join(cfg.vault, "wiki"), cfg.vault, ignore);
  const groups = new Map<string, string[]>();

  for (const rel of wikiFiles) {
    const abs = assertInsideVault(cfg.vault, path.join(cfg.vault, rel));
    const raw = fs.readFileSync(abs, "utf8");
    const { data } = parseFrontmatter(raw);
    const stem = path.basename(rel, ".md");
    const title = data.title || stem;
    const summary = data.summary ? ` — ${data.summary}` : "";
    const status = (data.status || "active").toLowerCase();
    const badge =
      status === "superseded"
        ? ` [${cfg.locale === "ko" ? "대체됨" : "superseded"}${
            data.superseded_by ? ` -> ${data.superseded_by}` : ""
          }]`
        : "";
    const category = rel.split("/")[1] || "other";
    const list = groups.get(category) ?? [];
    list.push(`- [[${stem}|${title}]]${badge} (\`${rel}\`)${summary}`);
    groups.set(category, list);
  }

  const lines: string[] = [msg.vault.indexTitle, "", msg.vault.indexIntro, ""];
  for (const [cat, items] of [...groups.entries()].sort()) {
    lines.push(`## ${cat}`, "", ...items, "");
  }
  const content = `${lines.join("\n").trim()}\n`;
  writeAtomically(assertInsideVault(cfg.vault, path.join(cfg.vault, "index.md")), content, 0o644);
  return content;
}

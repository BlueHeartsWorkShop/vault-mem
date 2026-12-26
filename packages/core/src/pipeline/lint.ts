import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { loadIgnorePatterns } from "../redact.js";
import { assertInsideVault, parseFrontmatter, walkMarkdown } from "../vault.js";
import { recordEvent } from "./events.js";

export interface LintReport {
  totalPages: number;
  brokenLinks: Array<{ file: string; target: string }>;
  orphanPages: string[];
  missingSummary: string[];
  reportPath?: string;
}

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function lint(
  cfg: VaultMemConfig,
  options: { writeReport?: boolean } = {},
): LintReport {
  const ignore = loadIgnorePatterns(cfg.vault);
  const files = walkMarkdown(path.join(cfg.vault, "wiki"), cfg.vault, ignore);
  const stems = new Set(files.map((rel) => path.basename(rel, ".md").toLowerCase()));
  const incoming = new Map<string, number>();
  for (const rel of files) {
    incoming.set(path.basename(rel, ".md").toLowerCase(), 0);
  }

  const brokenLinks: Array<{ file: string; target: string }> = [];
  const missingSummary: string[] = [];

  for (const rel of files) {
    const raw = fs.readFileSync(path.join(cfg.vault, rel), "utf8");
    const { data, body } = parseFrontmatter(raw);
    if (!data.summary) missingSummary.push(rel);

    const stripped = body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
    for (const match of stripped.matchAll(WIKILINK_RE)) {
      const target = match[1].trim();
      const key = path.basename(target, ".md").toLowerCase();
      if (!stems.has(key)) {
        brokenLinks.push({ file: rel, target });
      } else if (key !== path.basename(rel, ".md").toLowerCase()) {
        incoming.set(key, (incoming.get(key) ?? 0) + 1);
      }
    }
  }

  const orphanPages = files.filter(
    (rel) => (incoming.get(path.basename(rel, ".md").toLowerCase()) ?? 0) === 0,
  );

  let reportPath: string | undefined;
  if (options.writeReport) {
    const day = new Date().toLocaleDateString("sv-SE");
    const rel = `outputs/reports/${day}-lint.md`;
    const abs = assertInsideVault(cfg.vault, path.join(cfg.vault, rel));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const lines = [
      `# Vault Lint Report (${day})`,
      "",
      `- Total pages: ${files.length}`,
      `- Broken links: ${brokenLinks.length}`,
      `- Orphan pages: ${orphanPages.length}`,
      `- Missing summaries: ${missingSummary.length}`,
      "",
      "## Broken Links",
      ...(brokenLinks.length
        ? brokenLinks.map((b) => `- \`${b.file}\` -> \`[[${b.target}]]\``)
        : ["- None"]),
      "",
      "## Orphan Pages",
      ...(orphanPages.length ? orphanPages.map((p) => `- \`${p}\``) : ["- None"]),
      "",
    ];
    fs.writeFileSync(abs, lines.join("\n"), "utf8");
    reportPath = rel;
  }

  recordEvent(cfg.vault, {
    level: brokenLinks.length > 0 ? "warn" : "info",
    job: "lint",
    message: `lint completed (${files.length} pages, ${brokenLinks.length} broken, ${orphanPages.length} orphans)`,
    data: {
      totalPages: files.length,
      brokenLinks: brokenLinks.length,
      orphanPages: orphanPages.length,
    },
  });

  return {
    totalPages: files.length,
    brokenLinks,
    orphanPages,
    missingSummary,
    ...(reportPath ? { reportPath } : {}),
  };
}

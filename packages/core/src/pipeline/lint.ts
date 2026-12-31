import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { loadIgnorePatterns } from "../redact.js";
import {
  evaluateTemporalValidity,
  parseIsoDate,
  type ExpiredNoteInfo,
} from "../temporal.js";
import { assertInsideVault, parseFrontmatter, walkMarkdown } from "../vault.js";
import { recordEvent } from "./events.js";
import { enqueueStaleReviews } from "./review.js";

export interface LintReport {
  totalPages: number;
  brokenLinks: Array<{ file: string; target: string }>;
  orphanPages: string[];
  missingSummary: string[];
  expiredNotes: ExpiredNoteInfo[];
  staleQueued?: number;
  reportPath?: string;
}

const WIKILINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

export function lint(
  cfg: VaultMemConfig,
  options: { writeReport?: boolean; queueStale?: boolean; today?: string } = {},
): LintReport {
  const ignore = loadIgnorePatterns(cfg.vault);
  const files = walkMarkdown(path.join(cfg.vault, "wiki"), cfg.vault, ignore);
  const today = parseIsoDate(options.today) ?? new Date().toLocaleDateString("sv-SE");
  const stems = new Set(files.map((rel) => path.basename(rel, ".md").toLowerCase()));
  const incoming = new Map<string, number>();
  for (const rel of files) {
    incoming.set(path.basename(rel, ".md").toLowerCase(), 0);
  }

  const brokenLinks: Array<{ file: string; target: string }> = [];
  const missingSummary: string[] = [];
  const expiredNotes: ExpiredNoteInfo[] = [];

  for (const rel of files) {
    const raw = fs.readFileSync(path.join(cfg.vault, rel), "utf8");
    const { data, body } = parseFrontmatter(raw);
    if (!data.summary) missingSummary.push(rel);

    const status = (data.status ?? "active").trim().toLowerCase() || "active";
    if (status !== "superseded" && status !== "deprecated") {
      const validUntil = parseIsoDate(data.valid_until ?? data.validUntil) ?? undefined;
      const reviewAfter = parseIsoDate(data.review_after ?? data.reviewAfter) ?? undefined;
      const verifiedAt = parseIsoDate(data.verified_at ?? data.verifiedAt) ?? undefined;
      const validity = evaluateTemporalValidity({ validUntil, reviewAfter, verifiedAt }, today);
      if (validity.stale && validity.reason) {
        const title = data.title || /^#[ \t]+(.+)$/m.exec(body)?.[1].trim() || path.posix.basename(rel, ".md");
        const category = rel.split("/").length > 2 ? rel.split("/")[1] : "other";
        expiredNotes.push({
          rel,
          title,
          category,
          status,
          reason: validity.reason,
          ...(validUntil ? { validUntil } : {}),
          ...(reviewAfter ? { reviewAfter } : {}),
          ...(verifiedAt ? { verifiedAt } : {}),
          ...(data.updated ? { updated: data.updated } : {}),
          overdueDays: validity.overdueDays,
        });
      }
    }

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

  expiredNotes.sort((a, b) => b.overdueDays - a.overdueDays || a.rel.localeCompare(b.rel));

  let staleQueued: number | undefined;
  if (options.queueStale !== false && expiredNotes.length > 0) {
    staleQueued = enqueueStaleReviews(cfg, expiredNotes, today).length;
  }

  const orphanPages = files.filter(
    (rel) => (incoming.get(path.basename(rel, ".md").toLowerCase()) ?? 0) === 0,
  );

  let reportPath: string | undefined;
  if (options.writeReport) {
    const day = today;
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
      `- Expired / review-due notes: ${expiredNotes.length}`,
      "",
      "## Broken Links",
      ...(brokenLinks.length
        ? brokenLinks.map((b) => `- \`${b.file}\` -> \`[[${b.target}]]\``)
        : ["- None"]),
      "",
      "## Orphan Pages",
      ...(orphanPages.length ? orphanPages.map((p) => `- \`${p}\``) : ["- None"]),
      "",
      "## Expired / Review-Due Notes",
      ...(expiredNotes.length
        ? expiredNotes.map((n) => {
            const target = n.reason === "expired" ? `valid_until: ${n.validUntil}` : `review_after: ${n.reviewAfter}`;
            return `- \`${n.rel}\` (${n.reason}, ${target}, +${n.overdueDays}d)`;
          })
        : ["- None"]),
      "",
    ];
    fs.writeFileSync(abs, lines.join("\n"), "utf8");
    reportPath = rel;
  }

  recordEvent(cfg.vault, {
    level: brokenLinks.length > 0 || expiredNotes.length > 0 ? "warn" : "info",
    job: "lint",
    message: `lint completed (${files.length} pages, ${brokenLinks.length} broken, ${orphanPages.length} orphans, ${expiredNotes.length} expired/due)`,
    data: {
      totalPages: files.length,
      brokenLinks: brokenLinks.length,
      orphanPages: orphanPages.length,
      expiredNotes: expiredNotes.length,
    },
  });

  return {
    totalPages: files.length,
    brokenLinks,
    orphanPages,
    missingSummary,
    expiredNotes,
    ...(staleQueued !== undefined ? { staleQueued } : {}),
    ...(reportPath ? { reportPath } : {}),
  };
}

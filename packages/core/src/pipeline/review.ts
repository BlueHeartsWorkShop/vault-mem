import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { VaultMemConfig } from "../config.js";
import { getPageLinks, type PageLink } from "../links.js";
import { createEmbedProvider } from "../providers/index.js";
import { loadIgnorePatterns, isIgnored } from "../redact.js";
import { buildIndex, cosineSimilarity, fromBlob, normalizeSupersededTarget } from "../search.js";
import {
  evaluateTemporalValidity,
  parseIsoDate,
  type ExpiredNoteInfo,
  type ExpiryReason,
} from "../temporal.js";
import { tokenize } from "../tokenizer.js";
import {
  assertInsideVault,
  parseFrontmatter,
  parseTags,
  safeWikiPath,
  updateFrontmatter,
  walkMarkdown,
  writeAtomically,
} from "../vault.js";
import { recordEvent } from "./events.js";
import { acquireJobLock } from "./lock.js";
import { rebuildIndex } from "./wiki-index.js";

export interface ReviewReason {
  kind: "llm" | "tags" | "title" | "vector" | "temporal";
  detail: string;
  score?: number;
}

export interface PendingReview {
  id: string;
  kind: "supersede" | "stale";
  oldRel: string;
  oldTitle: string;
  oldSummary: string;
  oldTags: string[];
  oldExcerpt: string;
  newRel: string;
  newTitle: string;
  newSummary: string;
  newTags: string[];
  newExcerpt: string;
  reasons: ReviewReason[];
  confidence: number;
  diff: string;
  createdAt: string;
  staleReason?: ExpiryReason;
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
  overdueDays?: number;
  /** Computed on read by listPendingReviews; never persisted. */
  comparison?: ReviewComparison;
  /** Old vs new body diff, computed on read by listPendingReviews; never persisted. */
  contentDiff?: string;
}

export interface ReviewComparison {
  addedTags: string[];
  removedTags: string[];
  sharedTags: string[];
  addedHeadings: string[];
  removedHeadings: string[];
  oldChars: number;
  newChars: number;
  oldUpdated: string;
  newUpdated: string;
  oldCategory: string;
  newCategory: string;
}

export interface DismissedReview {
  oldRel: string;
  newRel: string;
  dismissedAt: string;
}

export interface ReviewQueueState {
  pending: PendingReview[];
  dismissed: DismissedReview[];
}

export interface VaultPageSummary {
  rel: string;
  category: string;
  title: string;
  summary: string;
  tags: string[];
  status: string;
  supersededBy: string;
  updated: string;
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
  replaces: string[];
}

export interface VaultPageDetail extends VaultPageSummary {
  body: string;
  raw: string;
  backlinks: PageLink[];
  outgoingLinks: PageLink[];
}

type DiffLine = { prefix: " " | "-" | "+"; line: string };

function diffLines(oldLines: string[], newLines: string[]): DiffLine[] {
  const edits: DiffLine[] = [];
  let start = 0;
  while (start < oldLines.length && oldLines[start] === newLines[start]) {
    edits.push({ prefix: " ", line: oldLines[start++] });
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  const rows = oldEnd - start;
  const cols = newEnd - start;
  // Bound memory for exceptionally large replacements.
  const width = cols + 1;
  const size = (rows + 1) * width;
  if (rows && cols && size <= 4_000_000) {
    const lengths = new Uint32Array(size);
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = cols - 1; j >= 0; j--) {
        const cell = i * width + j;
        lengths[cell] = oldLines[start + i] === newLines[start + j]
          ? 1 + lengths[cell + width + 1]
          : Math.max(lengths[cell + width], lengths[cell + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < rows || j < cols) {
      if (i < rows && j < cols && oldLines[start + i] === newLines[start + j]) {
        edits.push({ prefix: " ", line: oldLines[start + i++] });
        j++;
      } else if (i < rows && (j === cols || lengths[(i + 1) * width + j] >= lengths[i * width + j + 1])) {
        edits.push({ prefix: "-", line: oldLines[start + i++] });
      } else {
        edits.push({ prefix: "+", line: newLines[start + j++] });
      }
    }
  } else {
    for (let i = start; i < oldEnd; i++) edits.push({ prefix: "-", line: oldLines[i] });
    for (let j = start; j < newEnd; j++) edits.push({ prefix: "+", line: newLines[j] });
  }
  for (let i = oldEnd; i < oldLines.length; i++) edits.push({ prefix: " ", line: oldLines[i] });
  return edits;
}

export function buildUnifiedDiff(oldText: string, newText: string, rel: string, oldRel = rel): string {
  if (oldText === newText) return "";
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const edits = diffLines(lines(oldText), lines(newText));
  const hunks: Array<{ start: number; end: number }> = [];
  for (const [index, edit] of edits.entries()) {
    if (edit.prefix === " ") continue;
    const start = Math.max(0, index - 2);
    const end = Math.min(edits.length, index + 3);
    const last = hunks.at(-1);
    if (last && start <= last.end) last.end = end;
    else hunks.push({ start, end });
  }

  const output = [`--- a/${oldRel}\n`, `+++ b/${rel}\n`];
  const range = (before: number, count: number) =>
    count === 1 ? String(before + 1) : `${before + (count > 0 ? 1 : 0)},${count}`;
  let cursor = 0;
  let oldBefore = 0;
  let newBefore = 0;
  for (const { start, end } of hunks) {
    oldBefore += start - cursor;
    newBefore += start - cursor;
    const hunk = edits.slice(start, end);
    const oldCount = hunk.filter(({ prefix }) => prefix !== "+").length;
    const newCount = hunk.filter(({ prefix }) => prefix !== "-").length;
    output.push(`@@ -${range(oldBefore, oldCount)} +${range(newBefore, newCount)} @@\n`);
    for (const { prefix, line } of hunk) {
      output.push(prefix, line);
      if (!line.endsWith("\n")) output.push("\n\\ No newline at end of file\n");
    }
    oldBefore += oldCount;
    newBefore += newCount;
    cursor = end;
  }
  return output.join("");
}

function queuePath(vault: string): string {
  return assertInsideVault(vault, path.join(vault, ".vault-mem", "pending-reviews.json"));
}

export function readReviewQueue(vault: string): ReviewQueueState {
  if (!fs.existsSync(vault)) return { pending: [], dismissed: [] };
  const file = queuePath(vault);
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as ReviewQueueState;
    if (!Array.isArray(state?.pending) || !Array.isArray(state?.dismissed)) {
      throw new Error("Invalid review queue.");
    }
    return state;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { pending: [], dismissed: [] };
    throw err;
  }
}

export function writeReviewQueue(vault: string, state: ReviewQueueState): void {
  fs.mkdirSync(vault, { recursive: true });
  const file = queuePath(vault);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomically(file, `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

export function buildSupersededContent(
  oldRaw: string,
  newRel: string,
  newTitle: string,
  today = new Date().toLocaleDateString("sv-SE"),
): string {
  return updateFrontmatter(oldRaw, {
    status: "superseded",
    superseded_by: `[[${path.posix.basename(newRel, ".md")}|${newTitle}]]`,
    updated: today,
  });
}

export function buildVerifiedContent(
  raw: string,
  today = new Date().toLocaleDateString("sv-SE"),
): string {
  return updateFrontmatter(raw, {
    verified_at: today,
    updated: today,
  });
}

function staleDismissKey(reason: ExpiryReason, effectiveDate: string): string {
  return `stale:${reason}:${effectiveDate}`;
}

function readPage(cfg: VaultMemConfig, rel: string): VaultPageDetail {
  const raw = fs.readFileSync(assertInsideVault(cfg.vault, path.join(cfg.vault, rel)), "utf8");
  const { data, body } = parseFrontmatter(raw);
  const title = data.title || /^#[ \t]+(.+)$/m.exec(body)?.[1].trim() || path.posix.basename(rel, ".md");
  const header = raw.slice(0, raw.length - body.length);
  const tags = parseTags(header, data.tags ?? "");
  const validUntil = parseIsoDate(data.valid_until ?? data.validUntil) ?? undefined;
  const reviewAfter = parseIsoDate(data.review_after ?? data.reviewAfter) ?? undefined;
  const verifiedAt = parseIsoDate(data.verified_at ?? data.verifiedAt) ?? undefined;
  return {
    rel,
    category: rel.split("/").length > 2 ? rel.split("/")[1] : "other",
    title,
    summary: data.summary ?? "",
    tags,
    status: data.status?.trim() || "active",
    supersededBy: data.superseded_by ?? data.supersededBy ?? "",
    updated: data.updated ?? "",
    ...(validUntil ? { validUntil } : {}),
    ...(reviewAfter ? { reviewAfter } : {}),
    ...(verifiedAt ? { verifiedAt } : {}),
    replaces: [],
    body,
    raw,
    backlinks: [],
    outgoingLinks: [],
  };
}

function wikiPaths(cfg: VaultMemConfig): string[] {
  return walkMarkdown(path.join(cfg.vault, "wiki"), cfg.vault, loadIgnorePatterns(cfg.vault));
}

function summarize({ body, raw, ...summary }: VaultPageDetail): VaultPageSummary {
  return summary;
}

function replacementFor(target: string, pages: Map<string, VaultPageSummary>, byName: Map<string, VaultPageSummary>) {
  const normalized = normalizeSupersededTarget(target);
  if (!normalized) return undefined;
  const rel = /\.md$/i.test(normalized) ? normalized : `${normalized}.md`;
  return pages.get(rel) ?? pages.get(`wiki/${rel}`) ?? byName.get(path.posix.basename(rel));
}

export function listVaultPages(cfg: VaultMemConfig): VaultPageSummary[] {
  const pages = wikiPaths(cfg).map((rel) => summarize(readPage(cfg, rel)));
  const byRel = new Map(pages.map((page) => [page.rel, page]));
  const byName = new Map<string, VaultPageSummary>();
  for (const page of pages) {
    const name = path.posix.basename(page.rel);
    if (!byName.has(name)) byName.set(name, page);
  }
  for (const page of pages) {
    const replacement = replacementFor(page.supersededBy, byRel, byName);
    if (replacement && replacement !== page) replacement.replaces.push(page.rel);
  }
  return pages;
}

function requireWikiPath(rel: string): string {
  const trimmed = rel.trim();
  const safe = safeWikiPath(trimmed.replace(/\.md$/i, ".md"));
  if (!safe) throw new Error(`Invalid wiki path: ${rel}`);
  return safe.slice(0, -3) + trimmed.slice(-3);
}

export function readVaultPage(cfg: VaultMemConfig, rel: string): VaultPageDetail | null {
  try {
    const safeRel = requireWikiPath(rel);
    if (isIgnored(safeRel, loadIgnorePatterns(cfg.vault))) return null;
    const detail = readPage(cfg, safeRel);
    detail.replaces = listVaultPages(cfg).find((page) => page.rel === detail.rel)?.replaces ?? [];
    const { backlinks, outgoingLinks } = getPageLinks(cfg.vault, detail.rel);
    detail.backlinks = backlinks;
    detail.outgoingLinks = outgoingLinks;
    return detail;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function stale(status: string): boolean {
  return ["superseded", "deprecated"].includes(status.toLowerCase());
}

function overlap(a: Set<string>, b: Set<string>): { shared: number; jaccard: number } {
  const shared = [...a].filter((term) => b.has(term)).length;
  const union = a.size + b.size - shared;
  return { shared, jaccard: union ? shared / union : 0 };
}

function vectorSimilarities(vault: string, newRel: string): Map<string, number> {
  const scores = new Map<string, number>();
  try {
    const file = assertInsideVault(vault, path.join(vault, ".vault-mem", "search.db"));
    if (!fs.existsSync(file)) return scores;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      type VectorRow = { rel: string; model: string | null; vec: Uint8Array };
      const newRows = db.prepare("SELECT rel, model, vec FROM chunks WHERE rel = ? AND vec IS NOT NULL")
        .all(newRel) as unknown as VectorRow[];
      const vectors = newRows.filter((row) => row.vec.byteLength % 4 === 0)
        .map((row) => ({ model: row.model, vec: fromBlob(row.vec) }));
      if (vectors.length === 0) return scores;
      const oldRows = db.prepare("SELECT rel, model, vec FROM chunks WHERE rel <> ? AND vec IS NOT NULL")
        .iterate(newRel) as unknown as Iterable<VectorRow>;
      for (const row of oldRows) {
        if (row.vec.byteLength % 4 !== 0) continue;
        const oldVector = fromBlob(row.vec);
        for (const vector of vectors) {
          if (row.model !== vector.model) continue;
          const sim = cosineSimilarity(oldVector, vector.vec);
          if (sim >= 0.72 && sim > (scores.get(row.rel) ?? 0)) scores.set(row.rel, sim);
        }
      }
    } finally {
      db.close();
    }
  } catch {
    // The queue can use metadata when the optional search index is unavailable.
  }
  return scores;
}

function excerpt(body: string): string {
  const chars = Array.from(body.trim());
  return chars.length > 280 ? `${chars.slice(0, 279).join("")}…` : chars.join("");
}

const comparisonKey = (value: string) => value.normalize("NFC").toLowerCase();

function uniqueByKey(values: string[]): Map<string, string> {
  const unique = new Map<string, string>();
  for (const value of values) {
    const key = comparisonKey(value);
    if (!unique.has(key)) unique.set(key, value);
  }
  return unique;
}

function allHeadings(body: string): Map<string, string> {
  // Lines such as "# install" inside fenced code are not headings.
  const prose = body.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1.*$/gm, "");
  return uniqueByKey(Array.from(prose.matchAll(/^#{1,3}[ \t]+(.+)$/gm), (match) => match[1].trim().replace(/\s+/g, " "))
    .filter(Boolean));
}

export function extractHeadings(body: string): string[] {
  return [...allHeadings(body).values()].slice(0, 12);
}

const onlyIn = (values: Map<string, string>, other: Map<string, string>) =>
  [...values].filter(([key]) => !other.has(key)).map(([, value]) => value);

export function buildReviewComparison(oldPage: VaultPageDetail, newPage: VaultPageDetail): ReviewComparison {
  const oldTags = uniqueByKey(oldPage.tags);
  const newTags = uniqueByKey(newPage.tags);
  // Compare every heading: capping first would report headings past the cap as added or removed.
  const oldHeadings = allHeadings(oldPage.body);
  const newHeadings = allHeadings(newPage.body);
  return {
    addedTags: onlyIn(newTags, oldTags),
    removedTags: onlyIn(oldTags, newTags),
    sharedTags: [...newTags].filter(([key]) => oldTags.has(key)).map(([, value]) => value),
    addedHeadings: onlyIn(newHeadings, oldHeadings),
    removedHeadings: onlyIn(oldHeadings, newHeadings),
    oldChars: oldPage.body.trim().length,
    newChars: newPage.body.trim().length,
    oldUpdated: oldPage.updated,
    newUpdated: newPage.updated,
    oldCategory: oldPage.category,
    newCategory: newPage.category,
  };
}

function diffExcerpt(body: string): string {
  return body.match(/[^\n]*\n|[^\n]+$/g)?.slice(0, 400).join("") ?? "";
}

export function findSupersedeCandidates(
  cfg: VaultMemConfig,
  newRel: string,
  llmSuggestedOldRels: string[] = [],
): PendingReview[] {
  const safe = requireWikiPath(newRel);
  const next = readPage(cfg, safe);
  if (stale(next.status)) return [];
  const suggested = new Set(Array.isArray(llmSuggestedOldRels)
    ? llmSuggestedOldRels.flatMap((rel) => typeof rel === "string" ? [safeWikiPath(rel)] : [])
    : []);
  const titleTerms = (title: string) => new Set(tokenize(title, cfg.tokenizer).split(/\s+/).filter(Boolean));
  const tagTerms = (tags: string[]) => new Set(tags.map((tag) => tag.normalize("NFC").toLowerCase()));
  const newTitleTerms = titleTerms(next.title);
  const newTagTerms = tagTerms(next.tags);
  const vectors = vectorSimilarities(cfg.vault, safe);
  const createdAt = new Date().toISOString();
  const candidates: Array<{ old: VaultPageDetail; reasons: ReviewReason[]; confidence: number }> = [];

  for (const rel of wikiPaths(cfg)) {
    if (rel === safe) continue;
    const old = readPage(cfg, rel);
    if (stale(old.status)) continue;
    const reasons: ReviewReason[] = [];
    let confidence = 0;
    if (suggested.has(rel)) {
      reasons.push({ kind: "llm", detail: "Suggested by compile LLM", score: 0.65 });
      confidence += 0.65;
    }
    const tags = overlap(tagTerms(old.tags), newTagTerms);
    if (tags.shared >= 2 || (tags.shared >= 1 && tags.jaccard >= 0.4)) {
      const tagScore = Math.min(0.45, tags.shared * 0.2 + tags.jaccard * 0.2);
      reasons.push({ kind: "tags", detail: `Shared tags: ${[...tagTerms(old.tags)].filter((tag) => newTagTerms.has(tag)).join(", ")}`, score: tagScore });
      confidence += tagScore;
    }
    const title = overlap(titleTerms(old.title), newTitleTerms);
    if (title.shared >= 2 || title.jaccard >= 0.35) {
      const titleScore = Math.min(0.4, title.jaccard * 0.5);
      reasons.push({ kind: "title", detail: "Similar title", score: titleScore });
      confidence += titleScore;
    }
    const vector = vectors.get(rel);
    if (vector !== undefined) {
      const vectorScore = Math.min(0.45, (vector - 0.65) * 1.3);
      reasons.push({ kind: "vector", detail: `Vector similarity ${vector.toFixed(2)}`, score: vectorScore });
      confidence += vectorScore;
    }
    if (suggested.has(rel) || (confidence >= 0.45 && (safe.startsWith("wiki/decisions/") || reasons.length >= 2))) {
      candidates.push({ old, reasons, confidence: Math.min(1, confidence) });
    }
  }

  return candidates.sort((a, b) => b.confidence - a.confidence || a.old.rel.localeCompare(b.old.rel))
    .slice(0, 3)
    .map(({ old, reasons, confidence }) => ({
      id: "rev_" + createHash("sha1").update(`${old.rel}->${next.rel}`).digest("hex").slice(0, 10),
      kind: "supersede",
      oldRel: old.rel,
      oldTitle: old.title,
      oldSummary: old.summary,
      oldTags: old.tags,
      oldExcerpt: excerpt(old.body),
      newRel: next.rel,
      newTitle: next.title,
      newSummary: next.summary,
      newTags: next.tags,
      newExcerpt: excerpt(next.body),
      reasons,
      confidence,
      diff: buildUnifiedDiff(old.raw, buildSupersededContent(old.raw, next.rel, next.title), old.rel),
      createdAt,
    }));
}

function lockReviews(vault: string) {
  const lock = acquireJobLock(vault, "review", "review");
  if (!lock) throw new Error("Another vault-mem review operation is already running.");
  return lock;
}

export function enqueueSupersedeReviews(cfg: VaultMemConfig, newRel: string, llmSuggestedOldRels?: string[]): PendingReview[] {
  const lock = lockReviews(cfg.vault);
  try {
    const state = readReviewQueue(cfg.vault);
    const candidates = findSupersedeCandidates(cfg, newRel, llmSuggestedOldRels);
    const queued = candidates.filter((candidate) =>
      !state.pending.some(({ id }) => id === candidate.id) &&
      !state.dismissed.some(({ oldRel, newRel }) => oldRel === candidate.oldRel && newRel === candidate.newRel),
    );
    if (queued.length > 0) {
      state.pending.push(...queued);
      writeReviewQueue(cfg.vault, state);
    }
    return queued;
  } finally {
    lock.release();
  }
}

export function enqueueStaleReviews(
  cfg: VaultMemConfig,
  expiredNotes: ExpiredNoteInfo[],
  today = new Date().toLocaleDateString("sv-SE"),
): PendingReview[] {
  if (expiredNotes.length === 0) return [];
  const lock = lockReviews(cfg.vault);
  try {
    const state = readReviewQueue(cfg.vault);
    const createdAt = new Date().toISOString();
    const queued: PendingReview[] = [];
    for (const note of expiredNotes) {
      const safe = safeWikiPath(note.rel);
      if (!safe) continue;
      const effectiveDate = note.reason === "expired" ? (note.validUntil ?? "") : (note.reviewAfter ?? "");
      if (!effectiveDate) continue;
      const id = "stale_" + createHash("sha1").update(`${safe}|${note.reason}|${effectiveDate}`).digest("hex").slice(0, 10);
      const dismissKey = staleDismissKey(note.reason, effectiveDate);
      if (state.pending.some((item) => item.id === id)) continue;
      if (state.dismissed.some((item) => item.oldRel === safe && item.newRel === dismissKey)) continue;
      let page: VaultPageDetail;
      try {
        page = readPage(cfg, safe);
      } catch {
        continue;
      }
      if (stale(page.status)) continue;
      const reasonDetail = note.reason === "expired"
        ? `valid_until ${effectiveDate} passed (${note.overdueDays}d overdue)`
        : `review_after ${effectiveDate} reached (${note.overdueDays}d overdue)`;
      const review: PendingReview = {
        id,
        kind: "stale",
        oldRel: page.rel,
        oldTitle: page.title,
        oldSummary: page.summary,
        oldTags: page.tags,
        oldExcerpt: excerpt(page.body),
        newRel: "",
        newTitle: "",
        newSummary: "",
        newTags: [],
        newExcerpt: "",
        reasons: [{ kind: "temporal", detail: reasonDetail, score: 1 }],
        confidence: 1,
        diff: buildUnifiedDiff(page.raw, buildVerifiedContent(page.raw, today), page.rel),
        createdAt,
        staleReason: note.reason,
        ...(note.validUntil ? { validUntil: note.validUntil } : {}),
        ...(note.reviewAfter ? { reviewAfter: note.reviewAfter } : {}),
        ...(note.verifiedAt ? { verifiedAt: note.verifiedAt } : {}),
        overdueDays: note.overdueDays,
      };
      state.pending.push(review);
      queued.push(review);
    }
    if (queued.length > 0) {
      writeReviewQueue(cfg.vault, state);
    }
    return queued;
  } finally {
    lock.release();
  }
}

export function listPendingReviews(cfg: VaultMemConfig, today = new Date().toLocaleDateString("sv-SE")): PendingReview[] {
  const pages = new Map<string, { old: VaultPageDetail; next?: VaultPageDetail }>();
  const isActiveReview = (review: PendingReview): boolean => {
    try {
      const oldRel = requireWikiPath(review.oldRel);
      const oldAbs = assertInsideVault(cfg.vault, path.join(cfg.vault, oldRel));
      if (!fs.existsSync(oldAbs)) return false;
      const old = readPage(cfg, oldRel);
      if (stale(old.status)) return false;
      if (review.kind === "stale") {
        const validity = evaluateTemporalValidity(
          {
            validUntil: old.validUntil,
            reviewAfter: old.reviewAfter,
            verifiedAt: old.verifiedAt,
          },
          today,
        );
        if (!validity.stale) return false;
        pages.set(review.id, { old });
        return true;
      }
      const newRel = requireWikiPath(review.newRel);
      const newAbs = assertInsideVault(cfg.vault, path.join(cfg.vault, newRel));
      if (!fs.existsSync(newAbs)) return false;
      const next = readPage(cfg, newRel);
      if (stale(next.status)) return false;
      pages.set(review.id, { old, next });
      return true;
    } catch {
      return false;
    }
  };
  const state = readReviewQueue(cfg.vault);
  const pending = state.pending.filter(isActiveReview);
  if (pending.length !== state.pending.length) {
    const lock = acquireJobLock(cfg.vault, "review", "review");
    if (lock) {
      try {
        const latest = readReviewQueue(cfg.vault);
        const pruned = latest.pending.filter(isActiveReview);
        if (pruned.length !== latest.pending.length) {
          latest.pending = pruned;
          writeReviewQueue(cfg.vault, latest);
        }
      } finally {
        lock.release();
      }
    }
  }
  return pending.map((review) => {
    const entry = pages.get(review.id)!;
    if (review.kind === "stale") {
      const validity = evaluateTemporalValidity(
        {
          validUntil: entry.old.validUntil,
          reviewAfter: entry.old.reviewAfter,
          verifiedAt: entry.old.verifiedAt,
        },
        today,
      );
      return {
        ...review,
        staleReason: validity.reason ?? review.staleReason,
        overdueDays: validity.overdueDays,
        validUntil: entry.old.validUntil,
        reviewAfter: entry.old.reviewAfter,
        verifiedAt: entry.old.verifiedAt,
        diff: buildUnifiedDiff(entry.old.raw, buildVerifiedContent(entry.old.raw, today), entry.old.rel),
      };
    }
    const { old, next } = entry as { old: VaultPageDetail; next: VaultPageDetail };
    return {
      ...review,
      comparison: buildReviewComparison(old, next),
      contentDiff: buildUnifiedDiff(diffExcerpt(old.body), diffExcerpt(next.body), next.rel, old.rel),
    };
  });
}

function requireReview(state: ReviewQueueState, id: string): PendingReview {
  const review = state.pending.find((item) => item.id === id);
  if (!review) throw new Error(`Pending review not found: ${id}`);
  return review;
}

async function rebuildPageIndexes(cfg: VaultMemConfig): Promise<void> {
  rebuildIndex(cfg);
  const provider = createEmbedProvider(cfg);
  await buildIndex(cfg.vault, {
    tokenizer: cfg.tokenizer,
    embed: provider
      ? { enabled: true, model: provider.model, embedFn: (inputs) => provider.embed(inputs) }
      : undefined,
    onLog: (message) => recordEvent(cfg.vault, { level: "info", job: "review", message }),
  });
}

function writePage(cfg: VaultMemConfig, rel: string, raw: string): void {
  const file = assertInsideVault(cfg.vault, path.join(cfg.vault, rel));
  writeAtomically(file, raw, fs.statSync(file).mode & 0o777);
}

export async function approveReview(cfg: VaultMemConfig, id: string): Promise<{ ok: boolean; review?: PendingReview; error?: string }> {
  const lock = lockReviews(cfg.vault);
  try {
    const state = readReviewQueue(cfg.vault);
    let review: PendingReview;
    try {
      review = requireReview(state, id);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const old = readPage(cfg, requireWikiPath(review.oldRel));
    if (review.kind === "stale") {
      if (stale(old.status)) {
        return { ok: false, error: `Review source is no longer active: ${review.oldRel}` };
      }
      const verified = buildVerifiedContent(old.raw);
      writePage(cfg, old.rel, verified);
      await rebuildPageIndexes(cfg);
      recordEvent(cfg.vault, {
        level: "info",
        job: "review",
        message: `verified ${id}: ${old.rel}`,
      });
      state.pending = state.pending.filter((item) => item.id !== id);
      writeReviewQueue(cfg.vault, state);
      return { ok: true, review };
    }
    const next = readPage(cfg, requireWikiPath(review.newRel));
    if (old.rel === next.rel || stale(next.status)) {
      return { ok: false, error: `Review replacement is no longer active: ${review.newRel}` };
    }
    const superseded = buildSupersededContent(old.raw, next.rel, next.title);
    if (stale(old.status)) {
      const planned = parseFrontmatter(superseded).data.superseded_by;
      if (old.status.toLowerCase() !== "superseded" || old.supersededBy !== planned) {
        return { ok: false, error: `Review source is no longer active: ${review.oldRel}` };
      }
    } else {
      writePage(cfg, old.rel, superseded);
    }
    await rebuildPageIndexes(cfg);
    recordEvent(cfg.vault, {
      level: "info",
      job: "review",
      message: `approved ${id}: ${old.rel} -> ${next.rel}`,
    });
    state.pending = state.pending.filter((item) => item.id !== id && item.oldRel !== review.oldRel);
    writeReviewQueue(cfg.vault, state);
    return { ok: true, review };
  } finally {
    lock.release();
  }
}

export function dismissReview(cfg: VaultMemConfig, id: string): { ok: boolean; error?: string } {
  const lock = lockReviews(cfg.vault);
  try {
    const state = readReviewQueue(cfg.vault);
    let review: PendingReview;
    try {
      review = requireReview(state, id);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    const dismissKey = review.kind === "stale"
      ? staleDismissKey(
          review.staleReason ?? "expired",
          (review.staleReason === "review_due" ? review.reviewAfter : review.validUntil) ||
            review.validUntil ||
            review.reviewAfter ||
            "",
        )
      : review.newRel;
    const dismissed = { oldRel: review.oldRel, newRel: dismissKey, dismissedAt: new Date().toISOString() };
    state.pending = state.pending.filter((item) => item.id !== id);
    if (!state.dismissed.some((item) => item.oldRel === dismissed.oldRel && item.newRel === dismissed.newRel)) {
      state.dismissed.push(dismissed);
    }
    writeReviewQueue(cfg.vault, state);
    recordEvent(cfg.vault, { level: "info", job: "review", message: `dismissed ${id}: ${dismissed.oldRel} -> ${dismissed.newRel}` });
    return { ok: true };
  } finally {
    lock.release();
  }
}

export async function restorePage(cfg: VaultMemConfig, rel: string): Promise<{ ok: boolean; rel: string; error?: string }> {
  const lock = lockReviews(cfg.vault);
  try {
    const page = readPage(cfg, requireWikiPath(rel));
    writePage(cfg, page.rel, updateFrontmatter(page.raw, {
      status: "active",
      superseded_by: undefined,
      supersededBy: undefined,
      updated: new Date().toLocaleDateString("sv-SE"),
    }));
    await rebuildPageIndexes(cfg);
    recordEvent(cfg.vault, { level: "info", job: "review", message: `restored ${page.rel}` });
    return { ok: true, rel: page.rel };
  } finally {
    lock.release();
  }
}

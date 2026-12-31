import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expandTilde } from "./config.js";
import { createLinkResolver, extractPageLinks, getPageLinks, type LinkKind, type PageLink } from "./links.js";
import { isIgnored, loadIgnorePatterns } from "./redact.js";
import { normalizeSupersededTarget, type PendingSupersedeNotice } from "./search.js";
import { evaluateTemporalValidity, parseIsoDate, type ExpiryReason } from "./temporal.js";
import {
  assertInsideVault,
  parseFrontmatter,
  parseFrontmatterList,
  parseTags,
  safeWikiPath,
  walkMarkdown,
} from "./vault.js";

export interface TimelineCommit {
  hash: string;
  fullHash: string;
  date: string;
  timestamp: string;
  author: string;
  subject: string;
}

export interface LineageNode {
  rel: string;
  title: string;
  status: string;
  category: string;
  created?: string;
  updated?: string;
  validUntil?: string;
  verifiedAt?: string;
  expired?: boolean;
  exists: boolean;
  isCurrent: boolean;
  relation: "ancestor" | "current" | "descendant";
  depth: number;
  supersededBy?: string;
}

export interface TimelineDateMeta {
  created?: string;
  date?: string;
  updated?: string;
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
  stale: boolean;
  staleReason?: ExpiryReason;
  overdueDays: number;
  mtime?: string;
}

export interface TimelineLinkEntry {
  rel: string;
  title: string;
  category: string;
  status: string;
  kind: LinkKind;
  direction: "incoming" | "outgoing";
  updated?: string;
  validUntil?: string;
  expired?: boolean;
}

export type TimelineEventKind =
  | "created" | "updated" | "verified" | "valid_until" | "review_after"
  | "commit" | "replaces" | "superseded_by" | "pending_supersede" | "backlink" | "outgoing_link";

export interface TimelineEvent {
  date: string;
  timestamp?: string;
  kind: TimelineEventKind;
  summary: string;
  rel?: string;
  hash?: string;
}

export interface PageTimeline {
  rel: string;
  title: string;
  category: string;
  project?: string;
  tags: string[];
  status: string;
  supersededBy?: string;
  dates: TimelineDateMeta;
  lineage: { ancestors: LineageNode[]; current: LineageNode; descendants: LineageNode[]; hasCycle?: boolean };
  history: { isGitRepo: boolean; commits: TimelineCommit[]; totalCommits: number; truncated: boolean };
  links: { backlinks: TimelineLinkEntry[]; outgoingLinks: TimelineLinkEntry[] };
  pendingSupersede: PendingSupersedeNotice[];
  events: TimelineEvent[];
}

export interface TimelineOptions {
  limit?: number;
  linkLimit?: number;
  today?: string;
}

interface TimelinePage {
  rel: string;
  content: string;
  title: string;
  category: string;
  project?: string;
  tags: string[];
  status: string;
  supersededBy?: string;
  replacementRel?: string;
  replaces: string[];
  dates: TimelineDateMeta;
}

const MAX_LINEAGE_DEPTH = 20;
const MAX_READ_BYTES = 2 * 1024 * 1024;

function clampLimit(value: number | undefined, fallback: number, max: number): number {
  return value === undefined || Number.isNaN(value) ? fallback : Math.min(max, Math.max(1, Math.floor(value)));
}

function readTimelinePages(
  vaultDir: string,
  safeRel: string,
  absPath: string,
  ignorePatterns: string[],
  today: string,
): Map<string, TimelinePage> {
  const files = new Set([safeRel, ...walkMarkdown(path.join(vaultDir, "wiki"), vaultDir, ignorePatterns)]);
  const entries: Array<{ rel: string; content: string; mtime: string }> = [];
  for (const rel of files) {
    try {
      const file = rel === safeRel ? absPath : assertInsideVault(vaultDir, path.join(vaultDir, rel));
      const stat = fs.statSync(file);
      if (rel !== safeRel && stat.size > MAX_READ_BYTES) continue;
      entries.push({ rel, content: fs.readFileSync(file, "utf8"), mtime: stat.mtime.toISOString() });
    } catch (err) {
      if (rel === safeRel) throw err;
    }
  }
  const resolver = createLinkResolver(entries);
  const pages = new Map<string, TimelinePage>();
  for (const { rel, content, mtime } of entries) {
    const { data, body } = parseFrontmatter(content);
    const header = content.slice(0, content.length - body.length);
    const validUntil = parseIsoDate(data.valid_until ?? data.validUntil) ?? undefined;
    const reviewAfter = parseIsoDate(data.review_after ?? data.reviewAfter) ?? undefined;
    const verifiedAt = parseIsoDate(data.verified_at ?? data.verifiedAt) ?? undefined;
    const validity = evaluateTemporalValidity({ validUntil, reviewAfter, verifiedAt }, today);
    const supersededBy = (data.superseded_by ?? data.supersededBy)?.trim() || undefined;
    const replaces = parseFrontmatterList(header, "replaces", data.replaces ?? "")
      .flatMap((target) => resolver.resolve(target) ?? []);
    const key = rel.normalize("NFC");
    if (pages.has(key)) continue;
    pages.set(key, {
      rel,
      content,
      title: data.title?.trim() || /^#[ \t]+(.+?)[ \t]*$/m.exec(body)?.[1].trim() || path.posix.basename(rel).slice(0, -3),
      category: data.category?.trim().toLowerCase() || /^wiki\/([^/]+)\//.exec(rel)?.[1].toLowerCase() || "other",
      project: data.project?.trim() || undefined,
      tags: parseTags(header, data.tags ?? ""),
      status: data.status?.trim() || "active",
      supersededBy,
      replacementRel: supersededBy ? resolver.resolve(supersededBy) : undefined,
      replaces,
      dates: {
        created: parseIsoDate(data.created) ?? undefined,
        date: parseIsoDate(data.date) ?? undefined,
        updated: parseIsoDate(data.updated ?? data.updated_at) ?? undefined,
        validUntil,
        reviewAfter,
        verifiedAt,
        stale: validity.stale,
        staleReason: validity.reason,
        overdueDays: validity.overdueDays,
        mtime,
      },
    });
  }
  return pages;
}

function lineageNode(page: TimelinePage, relation: LineageNode["relation"], depth: number): LineageNode {
  const { rel, title, status, category, supersededBy, dates } = page;
  const { created, updated, validUntil, verifiedAt, staleReason } = dates;
  return {
    rel, title, status, category, created, updated, validUntil, verifiedAt,
    expired: staleReason === "expired", supersededBy,
    exists: true, isCurrent: relation === "current", relation, depth,
  };
}

function hasAncestorCycle(visited: Set<string>, reverse: Map<string, Set<string>>): boolean {
  // Count edges within the visited subgraph so converging branches do not signal cycles.
  const incoming = new Map([...visited].map((key) => [key, 0]));
  for (const key of visited) {
    for (const parent of reverse.get(key) ?? []) {
      const count = incoming.get(parent);
      if (count !== undefined) incoming.set(parent, count + 1);
    }
  }
  const ready = [...visited].filter((key) => incoming.get(key) === 0);
  for (const key of ready) {
    for (const parent of reverse.get(key) ?? []) {
      const count = incoming.get(parent);
      if (count === undefined) continue;
      incoming.set(parent, count - 1);
      if (count === 1) ready.push(parent);
    }
  }
  return ready.length < visited.size;
}

function buildLineage(page: TimelinePage, pages: Map<string, TimelinePage>): PageTimeline["lineage"] {
  const reverse = new Map<string, Set<string>>();
  const addParent = (child: string, parent: string): void => {
    const key = child.normalize("NFC");
    const parents = reverse.get(key) ?? new Set<string>();
    parents.add(parent.normalize("NFC"));
    reverse.set(key, parents);
  };
  for (const entry of pages.values()) {
    if (entry.replacementRel) addParent(entry.replacementRel, entry.rel);
    for (const parent of entry.replaces) addParent(entry.rel, parent);
  }

  const key = page.rel.normalize("NFC");
  const ancestors: LineageNode[] = [];
  const visited = new Set([key]);
  const queue = [{ key, depth: 0 }];
  for (const entry of queue) {
    if (entry.depth === MAX_LINEAGE_DEPTH) continue;
    for (const parent of reverse.get(entry.key) ?? []) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      const depth = entry.depth + 1;
      queue.push({ key: parent, depth });
      ancestors.push(lineageNode(pages.get(parent)!, "ancestor", -depth));
    }
  }
  ancestors.sort((a, b) => a.depth - b.depth
    || (a.updated ?? a.created ?? "").localeCompare(b.updated ?? b.created ?? "")
    || a.rel.localeCompare(b.rel));

  let hasCycle = hasAncestorCycle(visited, reverse);
  const descendants: LineageNode[] = [];
  const forwardVisited = new Set([key]);
  let source = page;
  for (let depth = 1; depth <= MAX_LINEAGE_DEPTH && source.supersededBy; depth++) {
    if (!source.replacementRel) {
      const target = normalizeSupersededTarget(source.supersededBy).replace(/\\/g, "/");
      const candidate = target.startsWith("wiki/") ? target : `wiki/${target}`;
      const rel = safeWikiPath(/\.md$/i.test(candidate) ? candidate.replace(/\.md$/i, ".md") : `${candidate}.md`)
        ?? (target || source.supersededBy);
      descendants.push({
        rel, title: target || source.supersededBy, status: "missing", category: "other",
        exists: false, isCurrent: false, relation: "descendant", depth,
      });
      break;
    }
    const nextKey = source.replacementRel.normalize("NFC");
    if (forwardVisited.has(nextKey)) {
      hasCycle = true;
      break;
    }
    forwardVisited.add(nextKey);
    source = pages.get(nextKey)!;
    descendants.push(lineageNode(source, "descendant", depth));
  }

  return { ancestors, current: lineageNode(page, "current", 0), descendants, ...(hasCycle ? { hasCycle } : {}) };
}

function readGitHistory(vaultDir: string, rel: string, limit: number): PageTimeline["history"] {
  const history: PageTimeline["history"] = { isGitRepo: false, commits: [], totalCommits: 0, truncated: false };
  const git = (args: string[]): string => execFileSync("git", ["-C", vaultDir, ...args], {
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: MAX_READ_BYTES,
    stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    const gitPath = path.join(vaultDir, ".git");
    const stat = fs.lstatSync(gitPath, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) return history;
    assertInsideVault(vaultDir, gitPath);
    history.isGitRepo = true;

    const commits: TimelineCommit[] = [];
    const log = git([
      "log", "--follow", "-n", String(limit + 1), "--pretty=format:%h%x1f%H%x1f%cI%x1f%an%x1f%s", "--", rel,
    ]);
    for (const line of log.split("\n")) {
      const [hash, fullHash, timestamp, author, ...subject] = line.split("\x1f");
      const date = parseIsoDate(timestamp);
      if (!hash || !fullHash || !date || author === undefined || !subject.length) continue;
      commits.push({ hash, fullHash, timestamp, date, author, subject: subject.join("\x1f") });
    }
    history.commits = commits.slice(0, limit);
    history.truncated = commits.length > limit;
    history.totalCommits = commits.length;
    if (history.truncated) {
      const count = Number(git(["rev-list", "--count", "HEAD", "--", rel]).trim());
      // The path-only count can be smaller than the observed history after a rename.
      if (Number.isSafeInteger(count)) history.totalCommits = Math.max(count, commits.length);
    }
  } catch {
    // History remains available when only the optional count command fails.
  }
  return history;
}

function readPendingSupersede(
  vaultDir: string,
  rel: string,
): Array<{ notice: PendingSupersedeNotice; createdAt?: string }> {
  try {
    const file = assertInsideVault(vaultDir, path.join(vaultDir, ".vault-mem", "pending-reviews.json"));
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return [];
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { pending?: unknown };
    if (!Array.isArray(parsed?.pending)) return [];

    const targetKey = rel.normalize("NFC");
    const reviews: ReturnType<typeof readPendingSupersede> = [];
    for (const entry of parsed.pending) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (
        item.kind !== "supersede" ||
        typeof item.oldRel !== "string" ||
        item.oldRel.normalize("NFC") !== targetKey ||
        typeof item.newRel !== "string"
      ) {
        continue;
      }
      const newRel = item.newRel.trim();
      if (!newRel) continue;
      const notice: PendingSupersedeNotice = { reviewId: typeof item.id === "string" ? item.id : "", newRel };
      if (typeof item.newTitle === "string" && item.newTitle.trim()) notice.newTitle = item.newTitle.trim();
      if (typeof item.confidence === "number" && Number.isFinite(item.confidence)) {
        notice.confidence = item.confidence;
      }
      reviews.push({ notice, createdAt: typeof item.createdAt === "string" ? item.createdAt.trim() : undefined });
    }
    return reviews.sort(({ notice: a }, { notice: b }) =>
      (b.confidence ?? 0) - (a.confidence ?? 0) || a.newRel.localeCompare(b.newRel));
  } catch {
    return [];
  }
}

function enrichLinks(
  links: PageLink[],
  direction: TimelineLinkEntry["direction"],
  pages: Map<string, TimelinePage>,
): TimelineLinkEntry[] {
  return links.map((link) => {
    const dates = pages.get(link.rel.normalize("NFC"))?.dates;
    return {
      ...link, direction,
      updated: dates?.updated ?? dates?.created ?? dates?.date,
      validUntil: dates?.validUntil,
      expired: dates ? dates.staleReason === "expired" : undefined,
    };
  }).sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? "") || a.rel.localeCompare(b.rel));
}

function readConnectedLinks(
  vaultDir: string,
  rel: string,
  limit: number,
  pages: Map<string, TimelinePage>,
): PageTimeline["links"] {
  const { backlinks, outgoingLinks } = getPageLinks(vaultDir, rel, { limit });
  // The link API filters uppercase Markdown extensions, which timeline paths accept.
  if ([...pages.values()].some((page) => !page.rel.endsWith(".md"))) {
    const resolver = createLinkResolver(pages.values());
    const key = rel.normalize("NFC");
    for (const page of pages.values()) {
      for (const { fromRel, toRel, kind } of extractPageLinks(page.rel, page.content, resolver)) {
        if (fromRel.endsWith(".md") && toRel.endsWith(".md")) continue;
        const incoming = toRel.normalize("NFC") === key;
        if (!incoming && fromRel.normalize("NFC") !== key) continue;
        const linked = pages.get((incoming ? fromRel : toRel).normalize("NFC"))!;
        const { rel, title, category, status } = linked;
        (incoming ? backlinks : outgoingLinks).push({ rel, title, category, status, kind });
      }
    }
    for (const links of [backlinks, outgoingLinks]) {
      links.sort((a, b) => a.kind.localeCompare(b.kind) || (a.rel < b.rel ? -1 : Number(a.rel > b.rel)));
    }
  }
  return {
    backlinks: enrichLinks(backlinks.slice(0, limit), "incoming", pages),
    outgoingLinks: enrichLinks(outgoingLinks.slice(0, limit), "outgoing", pages),
  };
}

const EVENT_PRIORITY: Record<TimelineEventKind, number> = {
  created: 0,
  updated: 1,
  verified: 2,
  review_after: 3,
  valid_until: 4,
  commit: 5,
  replaces: 6,
  superseded_by: 7,
  pending_supersede: 8,
  backlink: 9,
  outgoing_link: 10,
};

function buildEvents(
  timeline: Omit<PageTimeline, "events">,
  pending: ReturnType<typeof readPendingSupersede>,
  today: string,
): TimelineEvent[] {
  const { dates, history, lineage, links } = timeline;
  const events: TimelineEvent[] = [];
  const addDate = (date: string | undefined, kind: TimelineEventKind, summary: string): void => {
    if (date) events.push({ date, kind, summary });
  };
  const review = evaluateTemporalValidity({ reviewAfter: dates.reviewAfter, verifiedAt: dates.verifiedAt }, today);
  addDate(dates.created ?? dates.date, "created", "Page created");
  addDate(dates.updated, "updated", "Page updated");
  addDate(dates.verifiedAt, "verified", "Page verified");
  addDate(dates.reviewAfter, "review_after", review.stale
    ? `Review due (${review.overdueDays} days overdue)` : "Review due");
  addDate(dates.validUntil, "valid_until", dates.staleReason === "expired"
    ? `Validity ends (expired ${dates.overdueDays} days ago)` : "Validity ends");

  for (const { date, timestamp, hash, subject, author } of history.commits) {
    events.push({ date, timestamp, hash, kind: "commit", summary: `${subject} (${author})` });
  }
  for (const node of lineage.ancestors) {
    events.push({ date: node.updated ?? node.created ?? "", kind: "replaces", summary: `Replaces ${node.title}`, rel: node.rel });
  }
  for (const node of lineage.descendants) {
    events.push({
      date: node.updated ?? node.created ?? "", kind: "superseded_by",
      summary: `Superseded by ${node.title}${node.exists ? "" : " (missing)"}`, rel: node.rel,
    });
  }
  for (const { notice, createdAt } of pending) {
    const date = parseIsoDate(createdAt) ?? "";
    events.push({
      date, timestamp: date && createdAt !== date ? createdAt : undefined, kind: "pending_supersede",
      summary: `Proposed replacement by ${notice.newTitle ?? notice.newRel}`, rel: notice.newRel,
    });
  }
  for (const [entries, kind, label] of [
    [links.backlinks, "backlink", "Linked from"],
    [links.outgoingLinks, "outgoing_link", "Links to"],
  ] as const) {
    for (const link of entries.filter(({ kind }) => kind === "wikilink").slice(0, 20)) {
      events.push({ date: link.updated ?? "", kind, summary: `${label} ${link.title}`, rel: link.rel });
    }
  }
  return events.sort((a, b) => Number(!a.date) - Number(!b.date)
    || a.date.localeCompare(b.date)
    || (a.timestamp ?? "").localeCompare(b.timestamp ?? "")
    || EVENT_PRIORITY[a.kind] - EVENT_PRIORITY[b.kind]
    || a.summary.localeCompare(b.summary));
}

export function getPageTimeline(vault: string, rel: string, options?: TimelineOptions): PageTimeline | null {
  const trimmed = rel.trim();
  const safe = safeWikiPath(trimmed.replace(/\.md$/i, ".md"));
  if (!safe) throw new Error(`Invalid wiki path: ${rel}`);
  const safeRel = safe.slice(0, -3) + trimmed.slice(-3);
  const vaultDir = path.resolve(expandTilde(vault));
  if (!fs.lstatSync(vaultDir, { throwIfNoEntry: false })) return null;
  const absPath = assertInsideVault(vaultDir, path.join(vaultDir, safeRel));
  const ignorePatterns = loadIgnorePatterns(vaultDir);
  if (isIgnored(safeRel, ignorePatterns)) return null;
  if (!fs.existsSync(absPath) || !fs.lstatSync(absPath).isFile()) return null;

  const today = options?.today ?? new Date().toLocaleDateString("sv-SE");
  const pages = readTimelinePages(vaultDir, safeRel, absPath, ignorePatterns, today);
  const page = pages.get(safeRel.normalize("NFC"))!;
  const linkLimit = clampLimit(options?.linkLimit, 50, 200);
  const pending = readPendingSupersede(vaultDir, safeRel);
  const timeline: Omit<PageTimeline, "events"> = {
    rel: page.rel, title: page.title, category: page.category, project: page.project,
    tags: page.tags, status: page.status, supersededBy: page.supersededBy, dates: page.dates,
    lineage: buildLineage(page, pages),
    history: readGitHistory(vaultDir, safeRel, clampLimit(options?.limit, 20, 100)),
    links: readConnectedLinks(vaultDir, safeRel, linkLimit, pages),
    pendingSupersede: pending.map(({ notice }) => notice),
  };
  return { ...timeline, events: buildEvents(timeline, pending, today) };
}

export function formatPageTimeline(timeline: PageTimeline): string {
  const { rel, title, category, status, project, tags, supersededBy, dates, lineage, history, links, events } = timeline;
  const lines = [`# ${title}`, rel, `Category: ${category} | Status: ${status}`];
  if (project) lines.push(`Project: ${project}`);
  if (tags.length) lines.push(`Tags: ${tags.join(", ")}`);
  if (supersededBy) lines.push(`Superseded by: ${supersededBy}`);

  lines.push("", "## Dates");
  for (const [label, value] of [
    ["Created", dates.created], ["Date", dates.date], ["Updated", dates.updated],
    ["Verified", dates.verifiedAt], ["Valid until", dates.validUntil],
    ["Review after", dates.reviewAfter], ["File modified", dates.mtime],
  ]) {
    if (value) lines.push(`- ${label}: ${value}`);
  }
  if (dates.stale) {
    const label = dates.staleReason === "expired" ? "Expired" : "Review due";
    lines.push(`- ${label} (${dates.overdueDays} days overdue)`);
  }

  lines.push("", "## Lineage");
  for (const node of [...lineage.ancestors, lineage.current, ...lineage.descendants]) {
    lines.push(`- ${node.relation} (${node.depth}): ${node.title} [${node.status}] — ${node.rel}`);
  }
  if (lineage.hasCycle) lines.push("- Cycle detected");
  for (const notice of timeline.pendingSupersede) {
    const conf = notice.confidence !== undefined ? ` (${Math.round(notice.confidence * 100)}%)` : "";
    lines.push(`- pending supersede: ${notice.newTitle ?? notice.newRel} — ${notice.newRel}${conf}`);
  }

  lines.push("", "## Git History");
  if (!history.isGitRepo) lines.push("Git history unavailable.");
  else if (!history.commits.length) lines.push("No commits found.");
  else {
    if (history.truncated) lines.push(`Showing ${history.commits.length} of ${history.totalCommits} commits.`);
    for (const commit of history.commits) {
      lines.push(`- ${commit.date} ${commit.hash} ${commit.subject} (${commit.author})`);
    }
  }

  lines.push("", "## Connected Links");
  if (!links.backlinks.length && !links.outgoingLinks.length) lines.push("No connected links.");
  for (const link of [...links.backlinks, ...links.outgoingLinks]) {
    const date = link.updated ? ` | ${link.updated}` : "";
    const expired = link.expired ? " | expired" : "";
    lines.push(`- ${link.direction} ${link.kind}: ${link.title} — ${link.rel}${date}${expired}`);
  }

  lines.push("", "## Timeline Events");
  if (!events.length) lines.push("No timeline events.");
  for (const event of events) lines.push(`- ${event.date || "Undated"} — ${event.summary}`);
  return lines.join("\n");
}

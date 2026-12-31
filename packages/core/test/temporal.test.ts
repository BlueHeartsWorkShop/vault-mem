import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  VaultMemConfigSchema,
  approveReview,
  buildIndex,
  computeRecencyMultiplier,
  diffDays,
  dismissReview,
  evaluateTemporalValidity,
  getDbStats,
  initVault,
  lint,
  listPendingReviews,
  parseIsoDate,
  search,
  DEFAULT_CATEGORY_HALF_LIFE_DAYS,
} from "../src/index.js";

describe("temporal helpers", () => {
  it("parses valid ISO dates and rejects invalid calendar dates", () => {
    expect(parseIsoDate("2026-12-31")).toBe("2026-12-31");
    expect(parseIsoDate("2026-12-31T12:34:56Z")).toBe("2026-12-31");
    expect(parseIsoDate("2024-02-29")).toBe("2024-02-29");
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("2026-13-01")).toBeNull();
    expect(parseIsoDate("not-a-date")).toBeNull();
    expect(diffDays("2026-12-01", "2026-12-31")).toBe(30);
  });

  it("evaluates valid_until and review_after with verified_at override", () => {
    // valid_until boundary: strictly after valid_until is expired
    expect(evaluateTemporalValidity({ validUntil: "2026-12-31" }, "2026-12-31").stale).toBe(false);
    expect(evaluateTemporalValidity({ validUntil: "2026-12-30" }, "2026-12-31")).toEqual({
      stale: true,
      reason: "expired",
      overdueDays: 1,
      effectiveDate: "2026-12-30",
    });
    expect(
      evaluateTemporalValidity({ validUntil: "2026-12-30", verifiedAt: "2026-12-31" }, "2026-12-31").stale,
    ).toBe(false);

    // review_after boundary: on or after review_after is review_due
    expect(evaluateTemporalValidity({ reviewAfter: "2026-12-31" }, "2026-12-31")).toEqual({
      stale: true,
      reason: "review_due",
      overdueDays: 0,
      effectiveDate: "2026-12-31",
    });
    expect(
      evaluateTemporalValidity({ reviewAfter: "2026-12-31", verifiedAt: "2026-12-31" }, "2026-12-31").stale,
    ).toBe(false);
  });

  it("computes category-aware recency decay multiplier with floor and concepts exemption", () => {
    const cfg = {
      enabled: true,
      categoryHalfLifeDays: DEFAULT_CATEGORY_HALF_LIFE_DAYS,
      floor: 0.5,
    };
    expect(computeRecencyMultiplier("projects", "2026-01-01", { ...cfg, enabled: false }, "2026-12-31")).toBe(1);
    expect(computeRecencyMultiplier("concepts", "2025-01-01", cfg, "2026-12-31")).toBe(1);
    expect(computeRecencyMultiplier("projects", "2026-12-31", cfg, "2026-12-31")).toBeCloseTo(1, 5);
    // At exactly 1 half-life (90d), multiplier = 0.5 + 0.5 * 0.5 = 0.75
    expect(computeRecencyMultiplier("projects", "2026-10-02", cfg, "2026-12-31")).toBeCloseTo(0.75, 5);
    // Very old note never drops below floor
    expect(computeRecencyMultiplier("queries", "2010-01-01", cfg, "2026-12-31")).toBeGreaterThanOrEqual(0.5);
    expect(computeRecencyMultiplier("queries", "2010-01-01", cfg, "2026-12-31")).toBeLessThan(0.501);
  });
});

describe("temporal lint, stale queue, and search v4 integration", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-temporal-"));
    initVault(dir, { locale: "en", initGit: false });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const writeWiki = (rel: string, content: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  };

  it("detects expired and review_due notes in lint, queues stale reviews, verifies, dismisses, and auto-prunes", async () => {
    const cfg = VaultMemConfigSchema.parse({ vault: dir });
    writeWiki(
      "wiki/projects/expired.md",
      "---\ntitle: Expired Plan\nsummary: old plan\nvalid_until: 2026-12-01\nstatus: active\n---\n\nBody.\n",
    );
    writeWiki(
      "wiki/decisions/review-me.md",
      "---\ntitle: Review Decision\nsummary: check this\nreview_after: 2026-12-20\nstatus: active\n---\n\nBody.\n",
    );
    writeWiki(
      "wiki/howto/superseded-expired.md",
      "---\ntitle: Already Superseded\nsummary: done\nvalid_until: 2020-01-01\nstatus: superseded\n---\n\nBody.\n",
    );

    const rep = lint(cfg, { today: "2026-12-31", writeReport: true });
    expect(rep.expiredNotes.map((n) => n.rel)).toEqual([
      "wiki/projects/expired.md",
      "wiki/decisions/review-me.md",
    ]);
    expect(rep.expiredNotes[0]?.reason).toBe("expired");
    expect(rep.expiredNotes[0]?.overdueDays).toBe(30);
    expect(rep.expiredNotes[1]?.reason).toBe("review_due");
    expect(rep.staleQueued).toBe(2);
    expect(fs.readFileSync(path.join(dir, rep.reportPath!), "utf8")).toContain("## Expired / Review-Due Notes");

    const pending = listPendingReviews(cfg, "2026-12-31");
    expect(pending).toHaveLength(2);
    const expiredReview = pending.find((r) => r.oldRel === "wiki/projects/expired.md")!;
    const dueReview = pending.find((r) => r.oldRel === "wiki/decisions/review-me.md")!;
    expect(expiredReview.kind).toBe("stale");
    expect(expiredReview.diff).toContain("verified_at:");

    // Approve marks verified_at and removes from queue
    const approved = await approveReview(cfg, expiredReview.id);
    expect(approved.ok).toBe(true);
    const updatedRaw = fs.readFileSync(path.join(dir, "wiki/projects/expired.md"), "utf8");
    expect(updatedRaw).toContain("verified_at:");
    expect(updatedRaw).toContain("valid_until: 2026-12-01");

    // Dismiss prevents re-queueing for the same review_after date
    expect(dismissReview(cfg, dueReview.id).ok).toBe(true);
    const rep2 = lint(cfg, { today: "2026-12-31" });
    expect(rep2.staleQueued).toBe(0);
    expect(listPendingReviews(cfg, "2026-12-31")).toEqual([]);
  });

  it("auto-prunes stale review when the note is manually verified", () => {
    const cfg = VaultMemConfigSchema.parse({ vault: dir });
    const rel = "wiki/projects/manual.md";
    writeWiki(rel, "---\ntitle: Manual\nsummary: s\nvalid_until: 2026-12-01\nstatus: active\n---\n\nText.\n");
    expect(lint(cfg, { today: "2026-12-31" }).staleQueued).toBe(1);
    expect(listPendingReviews(cfg, "2026-12-31")).toHaveLength(1);

    writeWiki(
      rel,
      "---\ntitle: Manual\nsummary: s\nvalid_until: 2026-12-01\nverified_at: 2026-12-31\nstatus: active\n---\n\nText.\n",
    );
    expect(listPendingReviews(cfg, "2026-12-31")).toEqual([]);
  });

  it("migrates v3 DB losslessly to v4 and applies optional recency decay and expired flags", async () => {
    writeWiki(
      "wiki/projects/old-proj.md",
      "---\ntitle: Old Project\nupdated: 2026-01-01\nvalid_until: 2026-06-01\nstatus: active\n---\n\nquantumwidget guide\n",
    );
    writeWiki(
      "wiki/concepts/old-concept.md",
      "---\ntitle: Old Concept\nupdated: 2026-01-01\nstatus: active\n---\n\nquantumwidget guide\n",
    );

    const idx = await buildIndex(dir);
    expect(idx.total).toBe(2);
    expect(getDbStats(dir).schemaVersion).toBe(4);

    // Check v4 columns stored correctly
    const db = new DatabaseSync(path.join(dir, ".vault-mem", "search.db"), { readOnly: true });
    const row = db
      .prepare("SELECT valid_until FROM pages WHERE rel = ?")
      .get("wiki/projects/old-proj.md") as { valid_until: string };
    db.close();
    expect(row.valid_until).toBe("2026-06-01");

    // Disabled by default: both keep their raw RRF scores
    const noDecay = await search(dir, "quantumwidget", { today: "2026-12-31" });
    expect(noDecay.results).toHaveLength(2);
    const projNoDecay = noDecay.results.find((r) => r.rel === "wiki/projects/old-proj.md")!;
    const conceptNoDecay = noDecay.results.find((r) => r.rel === "wiki/concepts/old-concept.md")!;
    expect(projNoDecay.expired).toBe(true);
    expect(projNoDecay.validUntil).toBe("2026-06-01");
    expect(conceptNoDecay.expired).toBeUndefined();

    // Enabled: projects note decays significantly, concepts note keeps full RRF score
    const withDecay = await search(dir, "quantumwidget", {
      today: "2026-12-31",
      recencyDecay: {
        enabled: true,
        categoryHalfLifeDays: DEFAULT_CATEGORY_HALF_LIFE_DAYS,
        floor: 0.5,
      },
    });
    const projDecay = withDecay.results.find((r) => r.rel === "wiki/projects/old-proj.md")!;
    const conceptDecay = withDecay.results.find((r) => r.rel === "wiki/concepts/old-concept.md")!;
    expect(withDecay.results[0]?.rel).toBe("wiki/concepts/old-concept.md");
    expect(conceptDecay.score).toBeCloseTo(conceptNoDecay.score, 6);
    expect(projDecay.score).toBeLessThan(projNoDecay.score * 0.6);
  });
});

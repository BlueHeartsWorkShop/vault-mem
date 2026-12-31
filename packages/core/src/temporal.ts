export interface TemporalMeta {
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
}

export type ExpiryReason = "expired" | "review_due";

export interface ExpiredNoteInfo {
  rel: string;
  title: string;
  category: string;
  status: string;
  reason: ExpiryReason;
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
  updated?: string;
  overdueDays: number;
}

export interface TemporalValidityResult {
  stale: boolean;
  reason?: ExpiryReason;
  overdueDays: number;
  effectiveDate?: string;
}

export interface RecencyDecayConfig {
  enabled: boolean;
  defaultHalfLifeDays?: number;
  categoryHalfLifeDays?: Record<string, number>;
  floor?: number;
}

export const DEFAULT_CATEGORY_HALF_LIFE_DAYS: Record<string, number> = {
  decisions: 180,
  projects: 90,
  queries: 60,
  howto: 365,
};

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const MS_PER_DAY = 86_400_000;

export function parseIsoDate(value?: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = ISO_DATE_PREFIX_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function diffDays(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (!from || !to) return 0;
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / MS_PER_DAY);
}

export function evaluateTemporalValidity(
  meta: TemporalMeta,
  today = new Date().toLocaleDateString("sv-SE"),
): TemporalValidityResult {
  const validToday = parseIsoDate(today);
  if (!validToday) return { stale: false, overdueDays: 0 };

  const validUntil = parseIsoDate(meta.validUntil);
  const reviewAfter = parseIsoDate(meta.reviewAfter);
  const verifiedAt = parseIsoDate(meta.verifiedAt);

  if (validUntil && validToday > validUntil) {
    if (verifiedAt && verifiedAt > validUntil) {
      return { stale: false, overdueDays: 0 };
    }
    return {
      stale: true,
      reason: "expired",
      overdueDays: Math.max(0, diffDays(validUntil, validToday)),
      effectiveDate: validUntil,
    };
  }

  if (reviewAfter && validToday >= reviewAfter) {
    if (verifiedAt && verifiedAt >= reviewAfter) {
      return { stale: false, overdueDays: 0 };
    }
    return {
      stale: true,
      reason: "review_due",
      overdueDays: Math.max(0, diffDays(reviewAfter, validToday)),
      effectiveDate: reviewAfter,
    };
  }

  return { stale: false, overdueDays: 0 };
}

export function computeRecencyMultiplier(
  category: string,
  freshnessDate: string | undefined,
  config: RecencyDecayConfig | undefined,
  today = new Date().toLocaleDateString("sv-SE"),
): number {
  if (!config?.enabled) return 1;
  const parsedDate = parseIsoDate(freshnessDate);
  const parsedToday = parseIsoDate(today);
  if (!parsedDate || !parsedToday) return 1;

  const catKey = (category ?? "").trim().toLowerCase();
  const halfLifeDays =
    config.categoryHalfLifeDays && Object.hasOwn(config.categoryHalfLifeDays, catKey)
      ? config.categoryHalfLifeDays[catKey]
      : config.defaultHalfLifeDays;
  if (typeof halfLifeDays !== "number" || !Number.isFinite(halfLifeDays) || halfLifeDays <= 0) {
    return 1;
  }

  const ageDays = Math.max(0, diffDays(parsedDate, parsedToday));
  const rawFloor = typeof config.floor === "number" && Number.isFinite(config.floor) ? config.floor : 0.5;
  const floor = Math.min(1, Math.max(0.1, rawFloor));
  const multiplier = floor + (1 - floor) * Math.pow(0.5, ageDays / halfLifeDays);
  return Number.isFinite(multiplier) ? multiplier : 1;
}

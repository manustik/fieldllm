import type { ProfileId, ProfileResult } from "./schema.js";

export type VerdictLevel = "smooth" | "usable" | "sluggish" | "not-recommended";

export interface Verdict {
  level: VerdictLevel;
  label: string;
  reasons: string[];
}

/**
 * Thresholds are deliberately simple and documented in the methodology page.
 * "higherIsBetter" metrics: smooth >= X, usable >= Y, sluggish >= Z, else not-recommended.
 */
export const THRESHOLDS = {
  shortChat: {
    decode: { smooth: 20, usable: 10, sluggish: 5 }, // tok/s
  },
  longContext: {
    prefill: { smooth: 800, usable: 250, sluggish: 60 }, // tok/s
    decode: { smooth: 15, usable: 8, sluggish: 4 }, // tok/s
  },
} as const;

const LEVEL_ORDER: Record<VerdictLevel, number> = {
  smooth: 0,
  usable: 1,
  sluggish: 2,
  "not-recommended": 3,
};

export const VERDICT_LABELS: Record<VerdictLevel, string> = {
  smooth: "Smooth",
  usable: "Usable",
  sluggish: "Sluggish",
  "not-recommended": "Not recommended",
};

type HigherThresholds = { smooth: number; usable: number; sluggish: number };

function levelForHigherBetter(value: number | null | undefined, thresholds: HigherThresholds): VerdictLevel | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (value >= thresholds.smooth) return "smooth";
  if (value >= thresholds.usable) return "usable";
  if (value >= thresholds.sluggish) return "sluggish";
  return "not-recommended";
}

function worstLevel(levels: Array<VerdictLevel | null>): VerdictLevel | null {
  let worst: VerdictLevel | null = null;
  for (const level of levels) {
    if (level == null) continue;
    if (worst == null || LEVEL_ORDER[level] > LEVEL_ORDER[worst]) worst = level;
  }
  return worst;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Derives a human verdict from measured medians. Verdicts are never stored in
 * reports so threshold rules can evolve without invalidating collected data.
 */
export function verdictForProfile(
  result: Pick<ProfileResult, "profile" | "summary"> & { profile: ProfileId | string },
): Verdict | null {
  const { summary } = result;

  if (result.profile === "short-chat") {
    const decode = summary.decodeTokPerSecMedian;
    const level = levelForHigherBetter(decode, THRESHOLDS.shortChat.decode);
    if (level == null || decode == null) return null;
    return {
      level,
      label: VERDICT_LABELS[level],
      reasons: [`Decode ${round1(decode)} tok/s`],
    };
  }

  if (result.profile === "long-context") {
    const prefill = summary.prefillTokPerSecMedian;
    const decode = summary.decodeTokPerSecMedian;
    const prefillLevel = levelForHigherBetter(prefill, THRESHOLDS.longContext.prefill);
    const decodeLevel = levelForHigherBetter(decode, THRESHOLDS.longContext.decode);
    const level = worstLevel([prefillLevel, decodeLevel]);
    if (level == null) return null;

    const reasons: string[] = [];
    if (prefill != null) reasons.push(`Prefill ${Math.round(prefill)} tok/s`);
    if (decode != null) reasons.push(`Decode ${round1(decode)} tok/s`);
    return { level, label: VERDICT_LABELS[level], reasons };
  }

  return null;
}

export function worstVerdict(verdicts: Array<Verdict | null>): Verdict | null {
  let worst: Verdict | null = null;
  for (const verdict of verdicts) {
    if (verdict == null) continue;
    if (worst == null || LEVEL_ORDER[verdict.level] > LEVEL_ORDER[worst.level]) worst = verdict;
  }
  return worst;
}

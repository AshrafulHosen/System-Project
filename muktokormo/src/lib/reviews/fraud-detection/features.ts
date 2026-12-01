/**
 * Feature extraction: turns platform records into six 0–100 suspicion scores,
 * always from the reviewer's perspective so both review directions share one engine.
 * Pure and deterministic; the reference time is the review's own timestamp.
 */
import type { FeatureEvidence, FraudContext, FraudFeatures, HistoricalReview } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Platform thresholds. Each feature is a piecewise-linear ramp between "normal" and "excessive". */
export const THRESHOLDS = {
  similarityWindowDays: 180,
  frequency: { day: [1, 5], week: [3, 12], month: [6, 25] },
  accountAge: { highRiskDays: 3, mediumRiskDays: 30, matureDays: 180 },
  topRating: 4.5,
  extremeRating: 4.8,
  reciprocity: { topRatedMutual: [1, 4], contracts: [2, 6], compressedGapDays: 7, spreadGapDays: 60 },
  rating: { minReviewerHistory: 3, reviewerHistory: [2, 8], burstWindowHours: 72, burst: [2, 6], deviation: [1, 3], minRevieweeHistory: 3 },
  transaction: { minAmountBdt: 1000, minDurationHours: 2, unpaidFloor: 80 },
} as const;

const clamp = (x: number) => Math.min(100, Math.max(0, x));
const round2 = (x: number) => Math.round(x * 100) / 100;

/** 0 at or below `low`, 100 at or above `high`, linear between. */
export function ramp(x: number, low: number, high: number): number {
  if (x <= low) return 0;
  if (x >= high) return 100;
  return ((x - low) / (high - low)) * 100;
}

/** Lowercase, strip punctuation (keeping letters and digits in any script), split on whitespace. */
export function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize("NFKC")
      .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter(Boolean)
  );
}

/** J(A, B) = |A ∩ B| / |A ∪ B| × 100. */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return (shared / (a.size + b.size - shared)) * 100;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function textSimilarity(ctx: FraudContext) {
  const own = tokenize(ctx.review.text);
  const at = Date.parse(ctx.review.createdAt);
  const window = THRESHOLDS.similarityWindowDays * DAY;
  let best = { score: 0, againstReviewId: null as string | null, source: null as "reviewer" | "reviewee" | null };
  const compare = (list: HistoricalReview[], source: "reviewer" | "reviewee") => {
    for (const other of list) {
      if (other.id === ctx.review.id || Math.abs(Date.parse(other.createdAt) - at) > window) continue;
      const score = jaccard(own, tokenize(other.text));
      if (score > best.score) best = { score, againstReviewId: other.id, source };
    }
  };
  compare(ctx.reviewerReviews, "reviewer");
  compare(ctx.revieweeReviews, "reviewee");
  return { score: round2(best.score), evidence: { ...best, score: round2(best.score) } };
}

function reviewFrequency(ctx: FraudContext) {
  const at = Date.parse(ctx.review.createdAt);
  const within = (ms: number) =>
    1 + ctx.reviewerReviews.filter((r) => r.id !== ctx.review.id && at - Date.parse(r.createdAt) >= 0 && at - Date.parse(r.createdAt) <= ms).length;
  const counts = { last24h: within(DAY), last7d: within(7 * DAY), last30d: within(30 * DAY) };
  const f = THRESHOLDS.frequency;
  const score = Math.max(ramp(counts.last24h, f.day[0], f.day[1]), ramp(counts.last7d, f.week[0], f.week[1]), ramp(counts.last30d, f.month[0], f.month[1]));
  return { score: round2(score), evidence: counts };
}

/** 100 → 85 over the first 3 days, 85 → 25 by 30 days, 25 → 0 by 180 days. */
export function accountAgeRisk(ageDays: number | null): number {
  if (ageDays === null || !Number.isFinite(ageDays)) return 50;
  const { highRiskDays: h, mediumRiskDays: m, matureDays: mature } = THRESHOLDS.accountAge;
  const d = Math.max(0, ageDays);
  if (d <= h) return 100 - (d / h) * 15;
  if (d <= m) return 85 - ((d - h) / (m - h)) * 60;
  if (d <= mature) return 25 - ((d - m) / (mature - m)) * 25;
  return 0;
}

/** Starts at 100 and deducts risk for each piece of verified platform evidence. */
function transactionRisk(ctx: FraudContext) {
  const tx = ctx.transaction;
  const checks: FeatureEvidence["transactionChecks"] = [];
  const check = (name: string, passed: boolean, effect: number) => {
    checks.push({ check: name, passed, effect: passed ? effect : 0 });
    return passed ? effect : 0;
  };
  if (!tx.contractFound || !tx.reviewerIsParty || !tx.revieweeIsParty) {
    check("Contract exists and both users are its parties", false, 0);
    return { score: 100, evidence: checks };
  }
  check("Contract exists and both users are its parties", true, 0);
  let risk = 100;
  risk -= check("Proposal was awarded (accepted)", tx.awarded, 15);
  risk -= check("Contract is completed", tx.completed, 25);
  const fullyPaid = tx.totalAmount > 0 && tx.releasedAmount >= tx.totalAmount - 0.005;
  risk -= check("Payment released through escrow", fullyPaid, 35);
  if (!fullyPaid) risk -= check("Some payment released through escrow", tx.releasedAmount > 0, 15);
  const afterCompletion = Boolean(tx.releasedAt) && Date.parse(ctx.review.createdAt) >= Date.parse(tx.releasedAt as string);
  risk -= check("Review written after completion", afterCompletion, 10);
  risk -= check(`Contract value at least ৳${THRESHOLDS.transaction.minAmountBdt}`, tx.totalAmount >= THRESHOLDS.transaction.minAmountBdt, 15);
  if (tx.startedAt && tx.releasedAt) {
    const hours = (Date.parse(tx.releasedAt) - Date.parse(tx.startedAt)) / HOUR;
    const tooFast = hours < THRESHOLDS.transaction.minDurationHours;
    checks.push({ check: `Contract lasted at least ${THRESHOLDS.transaction.minDurationHours} hours`, passed: !tooFast, effect: tooFast ? -20 : 0 });
    if (tooFast) risk += 20;
  }
  // Escrow records are the platform's own proof of a real job; without any released
  // payment the review is unverified, whatever the contract status says.
  if (tx.releasedAmount <= 0) {
    checks.push({ check: "Payment recorded in the escrow ledger", passed: false, effect: 0 });
    risk = Math.max(risk, THRESHOLDS.transaction.unpaidFloor);
  }
  return { score: round2(clamp(risk)), evidence: checks };
}

/** Repeated, time-compressed, top-rated review exchanges between the same two users. */
function reciprocalBehavior(ctx: FraudContext) {
  const a = ctx.review.reviewerUserId;
  const b = ctx.review.revieweeUserId;
  const byContract = new Map<string, { ab?: HistoricalReview; ba?: HistoricalReview }>();
  for (const r of ctx.pairReviews) {
    const entry = byContract.get(r.contractId) ?? {};
    if (r.reviewerUserId === a && r.revieweeUserId === b) entry.ab = r;
    else if (r.reviewerUserId === b && r.revieweeUserId === a) entry.ba = r;
    byContract.set(r.contractId, entry);
  }
  const mutual = [...byContract.values()].filter((e) => e.ab && e.ba) as { ab: HistoricalReview; ba: HistoricalReview }[];
  const top = THRESHOLDS.topRating;
  const topRated = mutual.filter((e) => e.ab.rating >= top && e.ba.rating >= top);
  const times = topRated.map((e) => Math.max(Date.parse(e.ab.createdAt), Date.parse(e.ba.createdAt))).sort((x, y) => x - y);
  const gaps = times.slice(1).map((time, i) => (time - times[i]) / DAY);
  const gap = median(gaps);
  const r = THRESHOLDS.reciprocity;

  let score = 0;
  if (topRated.length >= 2) {
    const base = 0.8 * ramp(topRated.length, r.topRatedMutual[0], r.topRatedMutual[1]) + 0.2 * ramp(ctx.pairContracts, r.contracts[0], r.contracts[1]);
    const compression = gap === null ? 1 : 1 - 0.5 * (ramp(gap, r.compressedGapDays, r.spreadGapDays) / 100);
    score = base * compression;
  } else if (mutual.length >= 1) {
    score = 5;
  }
  return {
    score: round2(clamp(score)),
    evidence: { pairContracts: ctx.pairContracts, mutualExchanges: mutual.length, mutualTopRated: topRated.length, medianGapDays: gap === null ? null : round2(gap) },
  };
}

/** Uniform extreme ratings by the reviewer, top-rating bursts on the reviewee, or a sharp outlier. */
function ratingAnomaly(ctx: FraudContext) {
  const g = THRESHOLDS.rating;
  const own = [...ctx.reviewerReviews.filter((r) => r.id !== ctx.review.id), ctx.review];
  const extreme = (x: number) => x >= THRESHOLDS.extremeRating || x <= 1.5;
  const sameSide = own.filter((r) => (ctx.review.rating >= 3 ? r.rating >= THRESHOLDS.extremeRating : r.rating <= 1.5));
  const extremeShare = own.length ? sameSide.length / own.length : 0;
  const uniform = own.length >= g.minReviewerHistory && extreme(ctx.review.rating)
    ? extremeShare * ramp(own.length, g.reviewerHistory[0], g.reviewerHistory[1])
    : 0;

  const at = Date.parse(ctx.review.createdAt);
  const windowMs = g.burstWindowHours * HOUR;
  const received = [...ctx.revieweeReviews.filter((r) => r.id !== ctx.review.id), ctx.review];
  const burst = ctx.review.rating >= THRESHOLDS.extremeRating
    ? received.filter((r) => r.rating >= THRESHOLDS.extremeRating && Math.abs(Date.parse(r.createdAt) - at) <= windowMs).length
    : 0;
  const burstScore = ramp(burst, g.burst[0], g.burst[1]);

  const others = ctx.revieweeReviews.filter((r) => r.id !== ctx.review.id);
  const deviation = others.length >= g.minRevieweeHistory
    ? Math.abs(ctx.review.rating - others.reduce((sum, r) => sum + r.rating, 0) / others.length)
    : null;
  const deviationScore = deviation === null ? 0 : ramp(deviation, g.deviation[0], g.deviation[1]);

  return {
    score: round2(Math.max(uniform, burstScore, deviationScore)),
    evidence: {
      reviewerReviewCount: own.length,
      reviewerExtremeShare: round2(extremeShare),
      revieweeBurst72h: burst,
      deviationFromReviewee: deviation === null ? null : round2(deviation),
    },
  };
}

export function extractFeatures(ctx: FraudContext): { features: FraudFeatures; evidence: FeatureEvidence } {
  const text = textSimilarity(ctx);
  const frequency = reviewFrequency(ctx);
  const ageDays = ctx.reviewerCreatedAt ? (Date.parse(ctx.review.createdAt) - Date.parse(ctx.reviewerCreatedAt)) / DAY : null;
  const transaction = transactionRisk(ctx);
  const reciprocal = reciprocalBehavior(ctx);
  const rating = ratingAnomaly(ctx);
  return {
    features: {
      textSimilarity: text.score,
      reviewFrequency: frequency.score,
      accountAgeRisk: round2(accountAgeRisk(ageDays)),
      transactionAuthenticityRisk: transaction.score,
      reciprocalBehavior: reciprocal.score,
      ratingAnomaly: rating.score,
    },
    evidence: {
      maxSimilarity: text.evidence,
      reviewCounts: frequency.evidence,
      accountAgeDays: ageDays === null ? null : round2(ageDays),
      transactionChecks: transaction.evidence,
      reciprocity: reciprocal.evidence,
      rating: rating.evidence,
    },
  };
}

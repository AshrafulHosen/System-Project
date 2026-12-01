/** Bidirectional fuzzy review-fraud detection: feature extraction → hierarchical FIS → explanation. */
import { extractFeatures } from "./features";
import { ENGINE_VERSION, fuzzify, inferFraud } from "./fuzzy-engine";
import type { FeatureEvidence, FisResult, FraudAnalysis, FraudContext, FraudFeatures } from "./types";

export * from "./types";
export { ENGINE_VERSION, inferFraud, classify, triangular, trapezoidal, centroid, fuzzify, RULES } from "./fuzzy-engine";
export { extractFeatures, jaccard, tokenize, ramp, accountAgeRisk, THRESHOLDS } from "./features";

const pct = (x: number) => `${Math.round(x)}%`;

/** Plain-English reasons for every input that is at least partly Medium or High. */
export function buildReasons(features: FraudFeatures, evidence: FeatureEvidence, result: FisResult): string[] {
  const reasons: string[] = [];
  const level = (x: number) => (fuzzify(x).high > 0 ? "high" : fuzzify(x).medium > 0.5 ? "elevated" : null);

  const text = level(features.textSimilarity);
  if (text) {
    const who = evidence.maxSimilarity.source === "reviewer" ? "another review by the same reviewer" : "another review received by the same user";
    reasons.push(`Text similarity is ${text}: ${pct(evidence.maxSimilarity.score)} word overlap with ${who}.`);
  }
  const freq = level(features.reviewFrequency);
  if (freq) {
    const c = evidence.reviewCounts;
    reasons.push(`Review frequency is ${freq}: the reviewer posted ${c.last24h} in 24 hours, ${c.last7d} in 7 days and ${c.last30d} in 30 days.`);
  }
  const age = level(features.accountAgeRisk);
  if (age && evidence.accountAgeDays !== null) {
    reasons.push(`Account age risk is ${age}: the reviewer's account was ${evidence.accountAgeDays.toFixed(1)} days old when reviewing.`);
  }
  const tx = level(features.transactionAuthenticityRisk);
  if (tx) {
    const unpaid = evidence.transactionChecks.some((c) => c.check === "Payment recorded in the escrow ledger" && !c.passed);
    const failed = evidence.transactionChecks
      .filter((c) => !c.passed && !(unpaid && c.check.includes("payment released")))
      .map((c) => (c.check === "Payment recorded in the escrow ledger" ? "no payment recorded in the escrow ledger" : c.check.toLowerCase()));
    reasons.push(`Transaction evidence is weak: ${failed.length ? failed.join("; ") : "records are incomplete"}.`);
  }
  const rec = level(features.reciprocalBehavior);
  if (rec) {
    const r = evidence.reciprocity;
    const spacing = r.medianGapDays === null ? "" : `, about ${r.medianGapDays.toFixed(1)} days apart`;
    reasons.push(`Reciprocal behavior is ${rec}: ${r.mutualTopRated} mutual top-rated review exchanges across ${r.pairContracts} contracts${spacing}.`);
  }
  const rating = level(features.ratingAnomaly);
  if (rating) {
    const g = evidence.rating;
    const parts: string[] = [];
    if (g.reviewerReviewCount >= 3) parts.push(`${pct(g.reviewerExtremeShare * 100)} of the reviewer's ${g.reviewerReviewCount} reviews are extreme ratings`);
    if (g.revieweeBurst72h >= 2) parts.push(`${g.revieweeBurst72h} top ratings for the same user within 72 hours`);
    if (g.deviationFromReviewee !== null && g.deviationFromReviewee >= 1) parts.push(`${g.deviationFromReviewee.toFixed(1)} stars away from the user's usual rating`);
    reasons.push(`Rating pattern is ${rating}: ${parts.join("; ") || "unusual rating behaviour"}.`);
  }
  if (!reasons.length) reasons.push("No input showed a medium or high level of suspicion.");

  const top = result.activatedRules.filter((r) => r.stage === "FIS3").sort((a, b) => b.firingStrength - a.firingStrength)[0];
  if (top) reasons.push(`Final assessment driven by rule ${top.ruleId}: ${top.description} (strength ${top.firingStrength.toFixed(2)}).`);
  return reasons;
}

/** Runs the whole pipeline on a loaded context. */
export function analyzeReview(ctx: FraudContext): FraudAnalysis {
  const { features, evidence } = extractFeatures(ctx);
  const result = inferFraud(features);
  return {
    ...result,
    direction: ctx.review.direction,
    features,
    evidence,
    reasons: buildReasons(features, evidence, result),
    engineVersion: ENGINE_VERSION,
  };
}

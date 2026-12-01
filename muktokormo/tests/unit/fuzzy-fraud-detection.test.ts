import test from "node:test";
import assert from "node:assert/strict";
import {
  accountAgeRisk,
  analyzeReview,
  centroid,
  classify,
  extractFeatures,
  fuzzify,
  inferFraud,
  jaccard,
  ramp,
  RULES,
  tokenize,
  trapezoidal,
  triangular,
  type FraudContext,
  type FraudFeatures,
  type HistoricalReview,
} from "@/lib/reviews/fraud-detection";

const close = (actual: number, expected: number, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected} ± ${tolerance}, got ${actual}`);

const CALM: FraudFeatures = {
  textSimilarity: 5,
  reviewFrequency: 5,
  accountAgeRisk: 5,
  transactionAuthenticityRisk: 5,
  reciprocalBehavior: 0,
  ratingAnomaly: 10,
};
const run = (overrides: Partial<FraudFeatures>) => inferFraud({ ...CALM, ...overrides });

/* ------------------------------------------------------------ membership */

test("triangular membership follows max(0, min((x−a)/(b−a), (c−x)/(c−b)))", () => {
  assert.equal(triangular(20, 20, 45, 70), 0);
  assert.equal(triangular(45, 20, 45, 70), 1);
  close(triangular(32.5, 20, 45, 70), 0.5);
  close(triangular(65, 20, 45, 70), 0.2);
  assert.equal(triangular(80, 20, 45, 70), 0);
});

test("trapezoidal membership has a flat top and supports shoulders", () => {
  assert.equal(trapezoidal(0, 0, 0, 15, 30), 1, "left shoulder");
  assert.equal(trapezoidal(15, 0, 0, 15, 30), 1);
  close(trapezoidal(22.5, 0, 0, 15, 30), 0.5);
  assert.equal(trapezoidal(30, 0, 0, 15, 30), 0);
  assert.equal(trapezoidal(100, 60, 80, 100, 100), 1, "right shoulder");
  close(trapezoidal(70, 60, 80, 100, 100), 0.5);
});

test("input sets overlap: a value of 65 is partly Medium and partly High", () => {
  const mu = fuzzify(65);
  assert.ok(mu.medium > 0 && mu.high > 0 && mu.low === 0);
  for (let x = 0; x <= 100; x += 0.5) {
    const m = fuzzify(x);
    assert.ok(m.low + m.medium + m.high > 0, `no set covers ${x}`);
  }
});

test("centroid defuzzification matches hand-calculated centres of area", () => {
  close(centroid((z) => triangular(z, 20, 50, 80)) as number, 50, 1e-9);
  close(centroid((z) => trapezoidal(z, 40, 50, 70, 80)) as number, 60, 1e-9);
  // Right-angled triangle on [0, 90]: analytic centroid is 30; the discrete 0.5 grid gives 29.83.
  close(centroid((z) => (z <= 90 ? (90 - z) / 90 : 0)) as number, 30, 0.2);
  close(centroid((z) => (z <= 90 ? (90 - z) / 90 : 0), 0.01) as number, 30, 0.01);
  assert.equal(centroid(() => 0), null);
});

test("classification thresholds: 0–30 genuine, 31–60 suspicious, 61–100 high risk", () => {
  assert.equal(classify(0), "likely_genuine");
  assert.equal(classify(30), "likely_genuine");
  assert.equal(classify(30.01), "suspicious");
  assert.equal(classify(60), "suspicious");
  assert.equal(classify(60.01), "high_risk");
  assert.equal(classify(100), "high_risk");
});

test("every rule references its own stage's inputs", () => {
  const inputs = { FIS1: ["text", "age", "transaction"], FIS2: ["frequency", "reciprocal", "rating"], FIS3: ["content", "behavioral"] };
  for (const rule of RULES) for (const term of rule.when) assert.ok(inputs[rule.stage].includes(term.variable), `${rule.id} uses ${term.variable}`);
});

test("the rule base covers every combination of the six inputs", () => {
  const levels = [0, 25, 50, 75, 100];
  for (const a of levels) for (const b of levels) for (const c of levels) for (const d of levels) {
    const r = inferFraud({ textSimilarity: a, reviewFrequency: b, accountAgeRisk: c, transactionAuthenticityRisk: d, reciprocalBehavior: b, ratingAnomaly: a });
    assert.ok(r.activatedRules.some((x) => x.stage === "FIS3"), `no final rule for ${[a, b, c, d]}`);
    assert.ok(r.fraudScore >= 0 && r.fraudScore <= 100);
  }
});

/* ------------------------------------------------------------- scenarios */

test("scenario 1: genuine review with a verified transaction is likely genuine", () => {
  const r = run({});
  assert.equal(r.classification, "likely_genuine");
  assert.ok(r.fraudScore <= 30);
  assert.ok(r.activatedRules.some((x) => x.ruleId === "C3") && r.activatedRules.some((x) => x.ruleId === "F4"));
});

test("scenario 2: duplicate text with an unverified transaction is high risk", () => {
  const r = run({ textSimilarity: 95, transactionAuthenticityRisk: 100 });
  assert.equal(r.classification, "high_risk");
  assert.ok(r.fraudScore > 60);
  assert.ok(r.activatedRules.some((x) => x.ruleId === "C1"));
});

test("scenario 3: repeated reciprocal exchange with high frequency is high risk", () => {
  const r = run({ reciprocalBehavior: 90, reviewFrequency: 85 });
  assert.equal(r.classification, "high_risk");
  assert.ok(r.activatedRules.some((x) => x.ruleId === "B6"));
});

test("scenario 4: one unusual trait never triggers high risk", () => {
  const single: [keyof FraudFeatures, number][] = [
    ["accountAgeRisk", 100],
    ["ratingAnomaly", 100],
    ["reviewFrequency", 100],
    ["textSimilarity", 100],
    ["transactionAuthenticityRisk", 100],
    ["reciprocalBehavior", 100],
  ];
  for (const [feature, value] of single) {
    const r = run({ [feature]: value });
    assert.notEqual(r.classification, "high_risk", `${feature} alone gave ${r.fraudScore}`);
  }
  assert.equal(run({ accountAgeRisk: 100 }).classification, "likely_genuine", "a new account alone is not suspicious");
  assert.equal(run({ ratingAnomaly: 100 }).classification, "likely_genuine", "always giving five stars alone is not suspicious");
});

test("multiple suspicious indicators together escalate the score", () => {
  const one = run({ transactionAuthenticityRisk: 100 }).fraudScore;
  const two = run({ transactionAuthenticityRisk: 100, accountAgeRisk: 100 }).fraudScore;
  const many = run({ transactionAuthenticityRisk: 100, accountAgeRisk: 100, textSimilarity: 95, reciprocalBehavior: 90, reviewFrequency: 90 }).fraudScore;
  assert.ok(one < two && two <= many, `${one} < ${two} <= ${many}`);
});

test("intermediate FIS outputs are reported and stay in range", () => {
  const r = run({ textSimilarity: 45, transactionAuthenticityRisk: 45, reciprocalBehavior: 45 });
  assert.ok(r.contentTransactionRisk > 30 && r.contentTransactionRisk < 60);
  assert.ok(r.behavioralRisk > 30 && r.behavioralRisk < 60);
  assert.equal(r.classification, "suspicious");
  for (const rule of r.activatedRules) assert.ok(rule.firingStrength > 0 && rule.firingStrength <= 1);
});

/* ------------------------------------------------------------- features */

test("text preprocessing and Jaccard similarity", () => {
  assert.deepEqual([...tokenize("Excellent work. Highly recommended!")], ["excellent", "work", "highly", "recommended"]);
  assert.equal(jaccard(tokenize("Excellent work. Highly recommended."), tokenize("excellent WORK highly recommended")), 100);
  close(jaccard(tokenize("Excellent work. Highly recommended."), tokenize("Very good work. Highly recommended.")), 50);
  assert.equal(tokenize("চমৎকার কাজ, ধন্যবাদ!").size, 3, "Bangla words survive preprocessing");
  assert.equal(jaccard(new Set(), new Set()), 0);
});

test("ramps and account-age risk scale smoothly", () => {
  assert.equal(ramp(1, 1, 5), 0);
  assert.equal(ramp(3, 1, 5), 50);
  assert.equal(ramp(9, 1, 5), 100);
  assert.equal(accountAgeRisk(0), 100);
  close(accountAgeRisk(2), 90);
  close(accountAgeRisk(30), 25);
  assert.equal(accountAgeRisk(365), 0);
  for (let d = 0; d < 400; d += 1) assert.ok(accountAgeRisk(d + 1) <= accountAgeRisk(d), "risk falls as the account matures");
});

const CLIENT = "user-client";
const FREELANCER = "user-freelancer";
const T0 = Date.parse("2026-06-01T10:00:00.000Z");
const at = (hours: number) => new Date(T0 + hours * 3_600_000).toISOString();
let seq = 0;
const review = (reviewer: string, reviewee: string, hours: number, rating: number, text: string, contractId = `c-${seq}`): HistoricalReview => ({
  id: `r-${seq++}`,
  contractId,
  reviewerUserId: reviewer,
  revieweeUserId: reviewee,
  rating,
  text,
  createdAt: at(hours),
});

function verifiedContext(reviewer: string, reviewee: string, direction: FraudContext["review"]["direction"], overrides: Partial<FraudContext> = {}): FraudContext {
  const current = review(reviewer, reviewee, 0, 4.6, "Clear requirements, quick feedback and the final files were exactly what we agreed.", "c-main");
  return {
    review: { ...current, direction },
    reviewerCreatedAt: at(-24 * 400),
    transaction: {
      contractFound: true,
      reviewerIsParty: true,
      revieweeIsParty: true,
      awarded: true,
      completed: true,
      paymentStatus: "RELEASED",
      totalAmount: 25000,
      releasedAmount: 25000,
      startedAt: at(-24 * 20),
      releasedAt: at(-6),
    },
    reviewerReviews: [],
    revieweeReviews: [],
    pairReviews: [current],
    pairContracts: 1,
    ...overrides,
  };
}

test("feature extraction: a verified, ordinary review scores low on every input", () => {
  const { features } = extractFeatures(verifiedContext(CLIENT, FREELANCER, "client_to_freelancer"));
  for (const [name, value] of Object.entries(features)) assert.ok(value <= 30, `${name} = ${value}`);
  assert.equal(features.transactionAuthenticityRisk, 0);
  assert.equal(analyzeReview(verifiedContext(CLIENT, FREELANCER, "client_to_freelancer")).classification, "likely_genuine");
});

test("feature extraction: a review with no contract behind it is fully unverified", () => {
  const ctx = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer");
  ctx.transaction = { ...ctx.transaction, contractFound: false, reviewerIsParty: false };
  assert.equal(extractFeatures(ctx).features.transactionAuthenticityRisk, 100);
});

test("feature extraction: a 'completed' contract with no escrow payment is unverified", () => {
  const ctx = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer");
  ctx.transaction = { ...ctx.transaction, releasedAmount: 0 };
  const { features, evidence } = extractFeatures(ctx);
  assert.ok(features.transactionAuthenticityRisk >= 80, String(features.transactionAuthenticityRisk));
  assert.ok(evidence.transactionChecks.some((c) => c.check === "Payment recorded in the escrow ledger" && !c.passed));
  assert.equal(analyzeReview(ctx).classification, "suspicious", "missing payment alone is queued, not high risk");
});

test("feature extraction: copied text and review bursts are measured from records", () => {
  const copy = "Excellent work. Highly recommended.";
  const ctx = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer");
  ctx.review.text = copy;
  ctx.reviewerReviews = Array.from({ length: 6 }, (_, i) => review(CLIENT, `other-${i}`, -i - 1, 5, copy));
  const { features, evidence } = extractFeatures(ctx);
  assert.equal(features.textSimilarity, 100);
  assert.equal(evidence.maxSimilarity.source, "reviewer");
  assert.equal(evidence.reviewCounts.last24h, 7);
  assert.equal(features.reviewFrequency, 100);
});

test("feature extraction: compressed mutual five-star exchanges raise reciprocity; spread-out ones less", () => {
  const exchanges = (gapHours: number) => {
    const list: HistoricalReview[] = [];
    for (let i = 0; i < 5; i++) {
      list.push(review(CLIENT, FREELANCER, -i * gapHours, 5, "Great", `pair-${gapHours}-${i}`));
      list.push(review(FREELANCER, CLIENT, -i * gapHours + 1, 5, "Great", `pair-${gapHours}-${i}`));
    }
    return list;
  };
  const tight = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer", { pairReviews: exchanges(24), pairContracts: 5 });
  const spread = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer", { pairReviews: exchanges(24 * 90), pairContracts: 5 });
  const tightScore = extractFeatures(tight).features.reciprocalBehavior;
  const spreadScore = extractFeatures(spread).features.reciprocalBehavior;
  assert.ok(tightScore >= 80, `tight ${tightScore}`);
  assert.ok(spreadScore < tightScore && spreadScore <= 55, `spread ${spreadScore}`);
  const single = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer", { pairReviews: exchanges(24).slice(0, 2) });
  assert.ok(extractFeatures(single).features.reciprocalBehavior <= 10, "one mutual review is normal");
});

test("scenario 5: bidirectional symmetry — mirrored evidence gives identical results in both directions", () => {
  const build = (reviewer: string, reviewee: string, direction: FraudContext["review"]["direction"]) => {
    seq = 1000;
    const copy = "Excellent work. Highly recommended.";
    const ctx = verifiedContext(reviewer, reviewee, direction);
    ctx.review.text = copy;
    ctx.reviewerCreatedAt = at(-24);
    ctx.reviewerReviews = Array.from({ length: 4 }, (_, i) => review(reviewer, `x-${i}`, -i - 2, 5, copy));
    ctx.transaction = { ...ctx.transaction, completed: false, releasedAmount: 0, paymentStatus: "FUNDED" };
    return ctx;
  };
  const clientSide = analyzeReview(build(CLIENT, FREELANCER, "client_to_freelancer"));
  const freelancerSide = analyzeReview(build(FREELANCER, CLIENT, "freelancer_to_client"));
  assert.equal(clientSide.direction, "client_to_freelancer");
  assert.equal(freelancerSide.direction, "freelancer_to_client");
  assert.deepEqual(freelancerSide.features, clientSide.features);
  assert.equal(freelancerSide.fraudScore, clientSide.fraudScore);
  assert.equal(freelancerSide.classification, clientSide.classification);
  assert.notEqual(clientSide.classification, "likely_genuine", "copied text from a one-day-old account on an unpaid contract is flagged");
});

test("adding suspicious evidence never lowers the score along a single input", () => {
  for (const feature of Object.keys(CALM) as (keyof FraudFeatures)[]) {
    for (const base of [CALM, { ...CALM, transactionAuthenticityRisk: 100 }, { ...CALM, reciprocalBehavior: 90 }]) {
      let previous = -1;
      for (let v = 0; v <= 100; v += 5) {
        const score = inferFraud({ ...base, [feature]: v }).fraudScore;
        assert.ok(score >= previous - 0.5, `${feature}=${v} dropped from ${previous} to ${score}`);
        previous = Math.max(previous, score);
      }
    }
  }
});

test("analysis is deterministic and explains itself", () => {
  const ctx = verifiedContext(CLIENT, FREELANCER, "client_to_freelancer");
  ctx.transaction = { ...ctx.transaction, contractFound: false, reviewerIsParty: false };
  ctx.reviewerCreatedAt = at(-12);
  const a = analyzeReview(ctx);
  const b = analyzeReview(structuredClone(ctx));
  assert.deepEqual(a, b);
  assert.equal(a.classification, "high_risk");
  assert.ok(a.reasons.some((r) => r.startsWith("Transaction evidence is weak")));
  assert.ok(a.reasons.some((r) => r.startsWith("Account age risk is high")));
  assert.ok(a.activatedRules.every((r) => r.firingStrength > 0));
});

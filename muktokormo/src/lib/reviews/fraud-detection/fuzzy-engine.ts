/**
 * Hierarchical Mamdani fuzzy inference for review-fraud suspicion.
 *
 *   FIS 1  Content & transaction risk  ← text similarity, account age risk, transaction risk
 *   FIS 2  Behavioral risk             ← review frequency, reciprocal behavior, rating anomaly
 *   FIS 3  Final fraud suspicion       ← FIS 1 output, FIS 2 output
 *
 * AND = min, NOT = 1 − μ, aggregation = max, implication = min (clipping),
 * defuzzification = centroid over a discrete 0–100 grid (step 0.5).
 * Pure and deterministic: no I/O, no randomness, no machine learning.
 */
import type { ActivatedRule, FisResult, FisStage, FraudClassification, FraudFeatures, FuzzySet, OutputSet } from "./types";

export const ENGINE_VERSION = "mamdani-hfis-1.0";
export const GRID_STEP = 0.1;

/** μ(x; a, b, c) = max(0, min((x−a)/(b−a), (c−x)/(c−b))). */
export function triangular(x: number, a: number, b: number, c: number): number {
  if (x === b) return 1;
  const left = b === a ? (x >= b ? 1 : 0) : (x - a) / (b - a);
  const right = c === b ? (x <= b ? 1 : 0) : (c - x) / (c - b);
  return Math.max(0, Math.min(left, right));
}

/** μ(x; a, b, c, d) = max(0, min((x−a)/(b−a), 1, (d−x)/(d−c))). Shoulders when a = b or c = d. */
export function trapezoidal(x: number, a: number, b: number, c: number, d: number): number {
  const rise = b === a ? (x >= a ? 1 : 0) : (x - a) / (b - a);
  const fall = d === c ? (x <= d ? 1 : 0) : (d - x) / (d - c);
  return Math.max(0, Math.min(rise, 1, fall));
}

type Mf = (x: number) => number;

/** Input sets for all six variables and both intermediate risks (tuned overlap for smoother escalation). */
export const INPUT_SETS: Record<FuzzySet, Mf> = {
  low: (x) => trapezoidal(x, 0, 0, 14, 30),
  medium: (x) => triangular(x, 18, 45, 72),
  high: (x) => trapezoidal(x, 56, 78, 100, 100),
};

/** Output sets (Genuine 0–29, Suspicious 21–66, High Risk 56–100). FIS 1/2 reuse them as Low/Medium/High. */
export const OUTPUT_SETS: Record<OutputSet, Mf> = {
  genuine: (x) => trapezoidal(x, 0, 0, 14, 29),
  suspicious: (x) => triangular(x, 21, 44, 66),
  high_risk: (x) => trapezoidal(x, 56, 76, 100, 100),
};

const LEVEL_TO_OUTPUT: Record<FuzzySet, OutputSet> = { low: "genuine", medium: "suspicious", high: "high_risk" };

export function fuzzify(x: number): Record<FuzzySet, number> {
  const v = clamp(x);
  return { low: INPUT_SETS.low(v), medium: INPUT_SETS.medium(v), high: INPUT_SETS.high(v) };
}

/** Z* = Σ z·μ(z) / Σ μ(z) over the 0–100 grid. Returns null when nothing fired. */
export function centroid(mu: Mf, step = GRID_STEP): number | null {
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i * step <= 100 + 1e-9; i++) {
    const z = i * step;
    const m = mu(z);
    numerator += z * m;
    denominator += m;
  }
  return denominator > 0 ? numerator / denominator : null;
}

export function classify(score: number): FraudClassification {
  if (score <= 30) return "likely_genuine";
  if (score <= 60) return "suspicious";
  return "high_risk";
}

/* ------------------------------------------------------------------ rules */

type Term = { variable: string; set: FuzzySet; not?: boolean };
export interface FuzzyRule {
  id: string;
  stage: FisStage;
  when: Term[];
  then: FuzzySet;
  weight?: number;
  description: string;
}

const t = (variable: string, set: FuzzySet, not = false): Term => ({ variable, set, not });

/**
 * Rule base. IDs C1–C5, B3–B5 and F1–F4 follow the research methodology as written.
 * Changes, each needed because a stage only sees its own inputs, or to give every
 * input combination a defined output:
 *   C2  also requires "transaction NOT High"; otherwise its Medium output would pull the
 *       score down when C1/C4 already conclude High (adding evidence must not lower risk).
 *   C4  "transaction High AND rating anomaly High" → rating anomaly is a FIS 2 input,
 *       so FIS 1 uses "transaction High AND account age High".
 *   B1  "reciprocal High → High" → reciprocal High on its own gives Medium. Behavioral
 *       High now always needs two behavioral signals (B2, B5, B6), because repeat hiring
 *       between a genuine client and freelancer is common on freelancing platforms.
 *   B2  "frequency High AND account age High" → account age is a FIS 1 input,
 *       so FIS 2 uses "frequency High AND rating anomaly High" (a rating burst).
 *   F5  "content Low AND behavioral High" → High Risk instead of Suspicious. Every review
 *       here needs a completed, paid contract, so collusive rings usually show low content
 *       risk; since behavioral High already means two signals, it is escalated.
 *       Net effect for reciprocity alone is unchanged: Suspicious (via B1 → F8).
 *   C6–C9, B6–B10, F6–F9 are completeness rules.
 */
export const RULES: FuzzyRule[] = [
  // FIS 1 — content & transaction risk (T = text, A = account age, X = transaction)
  { id: "C1", stage: "FIS1", when: [t("text", "high"), t("transaction", "high")], then: "high", weight: 1.0, description: "Text similarity is High AND transaction risk is High" },
  { id: "C2", stage: "FIS1", when: [t("text", "high"), t("age", "high"), t("transaction", "high", true)], then: "medium", weight: 0.95, description: "Text similarity is High AND account age risk is High (transaction not unverified)" },
  { id: "C3", stage: "FIS1", when: [t("text", "low"), t("transaction", "low")], then: "low", weight: 0.9, description: "Text similarity is Low AND transaction risk is Low" },
  { id: "C4", stage: "FIS1", when: [t("transaction", "high"), t("age", "high")], then: "high", weight: 1.0, description: "Transaction risk is High AND account age risk is High" },
  { id: "C5", stage: "FIS1", when: [t("text", "medium"), t("transaction", "medium")], then: "medium", weight: 0.95, description: "Text similarity is Medium AND transaction risk is Medium" },
  { id: "C6", stage: "FIS1", when: [t("transaction", "high"), t("text", "high", true), t("age", "high", true)], then: "medium", weight: 0.85, description: "Transaction risk is High on its own" },
  { id: "C7", stage: "FIS1", when: [t("text", "high"), t("transaction", "high", true), t("age", "high", true)], then: "medium", weight: 0.85, description: "Text similarity is High on its own" },
  { id: "C8", stage: "FIS1", when: [t("transaction", "medium"), t("text", "low")], then: "low", weight: 0.75, description: "Transaction risk is Medium AND text similarity is Low" },
  { id: "C9", stage: "FIS1", when: [t("text", "medium"), t("transaction", "low")], then: "low", weight: 0.75, description: "Text similarity is Medium AND transaction risk is Low" },

  // FIS 2 — behavioral risk (F = frequency, R = reciprocity, G = rating anomaly)
  { id: "B1", stage: "FIS2", when: [t("reciprocal", "high"), t("frequency", "high", true), t("rating", "high", true)], then: "medium", weight: 0.85, description: "Reciprocal behavior is High on its own" },
  { id: "B2", stage: "FIS2", when: [t("frequency", "high"), t("rating", "high")], then: "high", weight: 1.0, description: "Review frequency is High AND rating anomaly is High" },
  { id: "B3", stage: "FIS2", when: [t("frequency", "high"), t("reciprocal", "medium")], then: "medium", weight: 0.95, description: "Review frequency is High AND reciprocal behavior is Medium" },
  { id: "B4", stage: "FIS2", when: [t("frequency", "low"), t("reciprocal", "low")], then: "low", weight: 0.9, description: "Review frequency is Low AND reciprocal behavior is Low" },
  { id: "B5", stage: "FIS2", when: [t("rating", "high"), t("reciprocal", "high")], then: "high", weight: 1.0, description: "Rating anomaly is High AND reciprocal behavior is High" },
  { id: "B6", stage: "FIS2", when: [t("frequency", "high"), t("reciprocal", "high")], then: "high", weight: 1.0, description: "Review frequency is High AND reciprocal behavior is High" },
  { id: "B7", stage: "FIS2", when: [t("frequency", "high"), t("reciprocal", "high", true), t("rating", "high", true)], then: "low", weight: 0.75, description: "Review frequency is High on its own" },
  { id: "B8", stage: "FIS2", when: [t("reciprocal", "medium")], then: "medium", weight: 0.8, description: "Reciprocal behavior is Medium" },
  { id: "B9", stage: "FIS2", when: [t("rating", "high"), t("frequency", "high", true), t("reciprocal", "high", true)], then: "low", weight: 0.75, description: "Rating anomaly is High on its own" },
  { id: "B10", stage: "FIS2", when: [t("frequency", "medium"), t("reciprocal", "low")], then: "low", weight: 0.75, description: "Review frequency is Medium AND reciprocal behavior is Low" },

  // FIS 3 — final assessment (Cn = content risk, Bh = behavioral risk)
  { id: "F1", stage: "FIS3", when: [t("content", "high"), t("behavioral", "high")], then: "high", description: "Content risk is High AND behavioral risk is High" },
  { id: "F2", stage: "FIS3", when: [t("content", "high"), t("behavioral", "medium")], then: "high", description: "Content risk is High AND behavioral risk is Medium" },
  { id: "F3", stage: "FIS3", when: [t("content", "medium"), t("behavioral", "medium")], then: "medium", description: "Content risk is Medium AND behavioral risk is Medium" },
  { id: "F4", stage: "FIS3", when: [t("content", "low"), t("behavioral", "low")], then: "low", description: "Content risk is Low AND behavioral risk is Low" },
  { id: "F5", stage: "FIS3", when: [t("content", "low"), t("behavioral", "high")], then: "high", description: "Content risk is Low AND behavioral risk is High" },
  { id: "F6", stage: "FIS3", when: [t("content", "medium"), t("behavioral", "high")], then: "high", description: "Content risk is Medium AND behavioral risk is High" },
  { id: "F7", stage: "FIS3", when: [t("content", "medium"), t("behavioral", "low")], then: "medium", description: "Content risk is Medium AND behavioral risk is Low" },
  { id: "F8", stage: "FIS3", when: [t("content", "low"), t("behavioral", "medium")], then: "medium", description: "Content risk is Low AND behavioral risk is Medium" },
  { id: "F9", stage: "FIS3", when: [t("content", "high"), t("behavioral", "low")], then: "high", description: "Content risk is High AND behavioral risk is Low" },
];

function clamp(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(100, Math.max(0, x));
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** Runs one Mamdani stage and returns its crisp output plus the rules that fired. */
export function runStage(stage: FisStage, inputs: Record<string, number>) {
  const memberships = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, fuzzify(value)]));
  const fired: { rule: FuzzyRule; strength: number }[] = [];
  for (const rule of RULES) {
    if (rule.stage !== stage) continue;
    const rawStrength = Math.min(
      ...rule.when.map((term) => {
        const mu = memberships[term.variable]?.[term.set];
        if (mu === undefined) throw new Error(`Rule ${rule.id} uses unknown input ${term.variable}`);
        return term.not ? 1 - mu : mu;
      })
    );
    const strength = rawStrength * (rule.weight ?? 1);
    if (strength > 0) fired.push({ rule, strength });
  }

  const aggregate: Mf = (z) => {
    let mu = 0;
    for (const { rule, strength } of fired) mu = Math.max(mu, Math.min(strength, OUTPUT_SETS[LEVEL_TO_OUTPUT[rule.then]](z)));
    return mu;
  };
  const crisp = centroid(aggregate) ?? 0;
  const activated: ActivatedRule[] = fired.map(({ rule, strength }) => ({
    ruleId: rule.id,
    stage,
    description: `${rule.description} → ${LEVEL_TO_OUTPUT[rule.then].replace("_", " ")}`,
    firingStrength: Math.round(strength * 10000) / 10000,
    outputSet: LEVEL_TO_OUTPUT[rule.then],
  }));
  return { output: round2(crisp), activated };
}

/** Full three-stage inference on the six features. */
export function inferFraud(features: FraudFeatures): FisResult {
  const fis1 = runStage("FIS1", {
    text: clamp(features.textSimilarity),
    age: clamp(features.accountAgeRisk),
    transaction: clamp(features.transactionAuthenticityRisk),
  });
  const fis2 = runStage("FIS2", {
    frequency: clamp(features.reviewFrequency),
    reciprocal: clamp(features.reciprocalBehavior),
    rating: clamp(features.ratingAnomaly),
  });
  const fis3 = runStage("FIS3", { content: fis1.output, behavioral: fis2.output });
  return {
    contentTransactionRisk: fis1.output,
    behavioralRisk: fis2.output,
    fraudScore: fis3.output,
    classification: classify(fis3.output),
    activatedRules: [...fis1.activated, ...fis2.activated, ...fis3.activated].sort(
      (a, b) => a.stage.localeCompare(b.stage) || b.firingStrength - a.firingStrength || a.ruleId.localeCompare(b.ruleId)
    ),
  };
}

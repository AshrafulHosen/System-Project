import { ENGINE_VERSION, inferFraud, jaccard, tokenize } from "./index";
import {
  validateBenchmarkReport,
  type BenchmarkModelMetrics,
  type BenchmarkReport,
} from "./benchmark";

const SIGNAL_COLUMNS = [
  "text_similarity_score",
  "review_frequency_score",
  "account_age_risk_score",
  "transaction_authenticity_risk_score",
  "reciprocal_behavior_score",
  "rating_anomaly_score",
] as const;

interface ParsedRow {
  review_id: string;
  group_id: string;
  createdAtMs: number;
  split: "train" | "test";
  label: 0 | 1;
  fraud_score?: number;
  signals?: number[];
  review_text?: string;
}

/** RFC-4180 compliant CSV parser supporting quoted fields and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      rows.push(row);
    }
  }

  return rows;
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

function standardize(trainX: number[][], testX: number[][]): { train: number[][]; test: number[][] } {
  const cols = trainX[0]?.length ?? 0;
  const n = trainX.length;
  const means = new Array<number>(cols).fill(0);
  const stds = new Array<number>(cols).fill(1);

  for (let j = 0; j < cols; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += trainX[i][j];
    const mean = sum / n;
    means[j] = mean;

    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = trainX[i][j] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / n);
    stds[j] = std > 1e-9 ? std : 1;
  }

  const transform = (rows: number[][]) =>
    rows.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));

  return { train: transform(trainX), test: transform(testX) };
}

function fitPredictLogisticRegression(
  trainXRaw: number[][],
  trainY: number[],
  testXRaw: number[][]
): number[] {
  const { train: trainX, test: testX } = standardize(trainXRaw, testXRaw);
  const n = trainX.length;
  const d = trainX[0]?.length ?? 0;
  const weights = new Array<number>(d).fill(0);
  let bias = 0;

  const lr = 0.15;
  const l2 = 0.02;
  const epochs = 260;

  // Adam optimizer for fast, deterministic convergence
  const mW = new Array<number>(d).fill(0);
  const vW = new Array<number>(d).fill(0);
  let mB = 0;
  let vB = 0;
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;

  for (let epoch = 1; epoch <= epochs; epoch++) {
    const gradW = new Array<number>(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      let z = bias;
      const row = trainX[i];
      for (let j = 0; j < d; j++) z += weights[j] * row[j];
      const err = sigmoid(z) - trainY[i];
      gradB += err;
      for (let j = 0; j < d; j++) gradW[j] += err * row[j];
    }

    const invN = 1 / n;
    gradB *= invN;
    mB = beta1 * mB + (1 - beta1) * gradB;
    vB = beta2 * vB + (1 - beta2) * gradB * gradB;
    const mBHat = mB / (1 - Math.pow(beta1, epoch));
    const vBHat = vB / (1 - Math.pow(beta2, epoch));
    bias -= (lr * mBHat) / (Math.sqrt(vBHat) + eps);

    const b1Pow = 1 - Math.pow(beta1, epoch);
    const b2Pow = 1 - Math.pow(beta2, epoch);
    for (let j = 0; j < d; j++) {
      const g = gradW[j] * invN + l2 * weights[j];
      mW[j] = beta1 * mW[j] + (1 - beta1) * g;
      vW[j] = beta2 * vW[j] + (1 - beta2) * g * g;
      const mHat = mW[j] / b1Pow;
      const vHat = vW[j] / b2Pow;
      weights[j] -= (lr * mHat) / (Math.sqrt(vHat) + eps);
    }
  }

  return testX.map((row) => {
    let z = bias;
    for (let j = 0; j < d; j++) z += weights[j] * row[j];
    return sigmoid(z);
  });
}

interface TreeNode {
  featureIndex: number;
  threshold: number;
  left?: TreeNode;
  right?: TreeNode;
  value?: number;
}

function buildTree(
  X: number[][],
  indices: number[],
  grad: number[],
  hess: number[],
  depth: number,
  maxDepth: number,
  lambda: number
): TreeNode {
  let sumG = 0;
  let sumH = 0;
  for (const idx of indices) {
    sumG += grad[idx];
    sumH += hess[idx];
  }
  const leafVal = -sumG / (sumH + lambda);
  if (depth >= maxDepth || indices.length < 6) {
    return { featureIndex: -1, threshold: 0, value: leafVal };
  }

  const baseScore = (sumG * sumG) / (sumH + lambda);
  const d = X[0]?.length ?? 0;
  let bestGain = 0;
  let bestFeat = -1;
  let bestThresh = 0;
  let bestLeft: number[] = [];
  let bestRight: number[] = [];

  for (let j = 0; j < d; j++) {
    const sorted = [...indices].sort((a, b) => X[a][j] - X[b][j]);
    let leftG = 0;
    let leftH = 0;
    for (let k = 0; k < sorted.length - 1; k++) {
      const idx = sorted[k];
      leftG += grad[idx];
      leftH += hess[idx];
      const nextIdx = sorted[k + 1];
      const v = X[idx][j];
      const vNext = X[nextIdx][j];
      if (v === vNext) continue;
      if (k + 1 < 2 || sorted.length - (k + 1) < 2) continue;

      const rightG = sumG - leftG;
      const rightH = sumH - leftH;
      const gain =
        0.5 *
        ((leftG * leftG) / (leftH + lambda) +
          (rightG * rightG) / (rightH + lambda) -
          baseScore);
      if (gain > bestGain) {
        bestGain = gain;
        bestFeat = j;
        bestThresh = 0.5 * (v + vNext);
      }
    }
  }

  if (bestFeat === -1 || bestGain <= 1e-6) {
    return { featureIndex: -1, threshold: 0, value: leafVal };
  }

  bestLeft = [];
  bestRight = [];
  for (const idx of indices) {
    if (X[idx][bestFeat] <= bestThresh) bestLeft.push(idx);
    else bestRight.push(idx);
  }

  return {
    featureIndex: bestFeat,
    threshold: bestThresh,
    left: buildTree(X, bestLeft, grad, hess, depth + 1, maxDepth, lambda),
    right: buildTree(X, bestRight, grad, hess, depth + 1, maxDepth, lambda),
  };
}

function predictTree(node: TreeNode, row: number[]): number {
  if (node.value !== undefined) return node.value;
  if (row[node.featureIndex] <= node.threshold) {
    return node.left ? predictTree(node.left, row) : 0;
  }
  return node.right ? predictTree(node.right, row) : 0;
}

function fitPredictGradientBoostedTrees(
  trainX: number[][],
  trainY: number[],
  testX: number[][]
): number[] {
  const n = trainX.length;
  const posCount = trainY.reduce((a, b) => a + b, 0);
  const baseProb = Math.max(0.01, Math.min(0.99, posCount / Math.max(1, n)));
  const baseLogit = Math.log(baseProb / (1 - baseProb));

  const trainLogits = new Array<number>(n).fill(baseLogit);
  const testLogits = new Array<number>(testX.length).fill(baseLogit);
  const indices = Array.from({ length: n }, (_, i) => i);

  const nEstimators = 55;
  const learningRate = 0.09;
  const maxDepth = 3;
  const lambda = 1.5;

  for (let m = 0; m < nEstimators; m++) {
    const grad = new Array<number>(n);
    const hess = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(trainLogits[i]);
      grad[i] = p - trainY[i];
      hess[i] = Math.max(1e-4, p * (1 - p));
    }

    const tree = buildTree(trainX, indices, grad, hess, 0, maxDepth, lambda);
    for (let i = 0; i < n; i++) {
      trainLogits[i] += learningRate * predictTree(tree, trainX[i]);
    }
    for (let i = 0; i < testX.length; i++) {
      testLogits[i] += learningRate * predictTree(tree, testX[i]);
    }
  }

  return testLogits.map(sigmoid);
}

/** Matches muktokormo_fraud_benchmark.py ranking_metrics + trapezoidal PR-AUC. */
function computeRankingMetrics(
  testRows: ParsedRow[],
  scores: number[],
  budget: number
): BenchmarkModelMetrics {
  const n = testRows.length;
  const totalFraud = testRows.reduce((sum, r) => sum + r.label, 0);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => {
    if (scores[b] !== scores[a]) return scores[b] - scores[a];
    return testRows[a].review_id < testRows[b].review_id
      ? -1
      : testRows[a].review_id > testRows[b].review_id
        ? 1
        : 0;
  });

  let caught = 0;
  for (let i = 0; i < budget; i++) {
    caught += testRows[order[i]].label;
  }

  const cutoffScore = scores[order[budget - 1]];
  let tiedAtCutoff = 0;
  for (let i = 0; i < n; i++) {
    if (scores[i] === cutoffScore) tiedAtCutoff++;
  }

  // Build precision-recall curve points from descending unique score thresholds
  const prPoints: { recall: number; precision: number }[] = [];
  let tp = 0;
  let fp = 0;
  let idx = 0;
  while (idx < n) {
    const s = scores[order[idx]];
    while (idx < n && scores[order[idx]] === s) {
      if (testRows[order[idx]].label === 1) tp++;
      else fp++;
      idx++;
    }
    prPoints.push({
      recall: totalFraud > 0 ? tp / totalFraud : 0,
      precision: tp + fp > 0 ? tp / (tp + fp) : 1,
    });
  }
  // Anchor at recall = 0, precision = 1 (matching sklearn precision_recall_curve)
  const curve = [{ recall: 0, precision: 1 }, ...prPoints];
  let prAuc = 0;
  for (let i = 1; i < curve.length; i++) {
    const dr = curve[i].recall - curve[i - 1].recall;
    const avgP = 0.5 * (curve[i].precision + curve[i - 1].precision);
    prAuc += dr * avgP;
  }

  return {
    fraud_in_top_k: caught,
    precision_at_k: caught / budget,
    recall_at_k: totalFraud > 0 ? caught / totalFraud : 0,
    pr_auc: Math.max(0, Math.min(1, prAuc)),
    tied_at_cutoff: tiedAtCutoff,
  };
}

function buildTextFeatures(
  trainRows: ParsedRow[],
  testRows: ParsedRow[]
): {
  trainX: number[][];
  testX: number[][];
  testFuzzyScores: number[];
} {
  const allRows = [...trainRows, ...testRows];
  const tokenSets = allRows.map((r) => tokenize(r.review_text ?? ""));
  const crossGroupSims = new Array<number>(allRows.length).fill(0);
  const repeatHits = new Array<number>(allRows.length).fill(0);

  // Track exact text, sentence, and 4-gram shingle reuse across distinct prior groups in O(1)
  const exactGroupMap = new Map<string, Set<string>>();
  const sentenceGroupMap = new Map<string, Set<string>>();
  const shingleGroupMap = new Map<string, Set<string>>();
  const sentenceReuseHits = new Array<number>(allRows.length).fill(0);
  const shingleReuseHits = new Array<number>(allRows.length).fill(0);

  // Compare each review against recent prior reviews from *other* groups (0..100 from jaccard)
  const simWindow = allRows.length > 5000 ? 100 : 350;
  for (let i = 0; i < allRows.length; i++) {
    const rawText = allRows[i].review_text ?? "";
    const normText = rawText.trim().toLowerCase();
    const sentences = normText
      .split(/[.!?]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    const words = normText
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 0);
    const shingles: string[] = [];
    for (let w = 0; w <= words.length - 4; w++) {
      shingles.push(`${words[w]} ${words[w + 1]} ${words[w + 2]} ${words[w + 3]}`);
    }

    const priorExactGroups = exactGroupMap.get(normText);
    let best = priorExactGroups && priorExactGroups.size > 0 ? 100 : 0;
    let hits = priorExactGroups ? priorExactGroups.size : 0;

    let maxSentReuse = 0;
    for (const sent of sentences) {
      const gSet = sentenceGroupMap.get(sent);
      if (gSet) {
        const count = gSet.has(allRows[i].group_id) ? gSet.size - 1 : gSet.size;
        if (count > maxSentReuse) maxSentReuse = count;
      }
    }
    sentenceReuseHits[i] = maxSentReuse;

    let maxShingleReuse = 0;
    for (const sh of shingles) {
      const gSet = shingleGroupMap.get(sh);
      if (gSet) {
        const count = gSet.has(allRows[i].group_id) ? gSet.size - 1 : gSet.size;
        if (count > maxShingleReuse) maxShingleReuse = count;
      }
    }
    shingleReuseHits[i] = maxShingleReuse;

    if (best < 100) {
      const start = Math.max(0, i - simWindow);
      for (let j = start; j < i; j++) {
        if (allRows[j].group_id === allRows[i].group_id) continue;
        const sim = jaccard(tokenSets[i], tokenSets[j]);
        if (sim > best) best = sim;
        if (sim >= 65) hits++;
      }
    }
    crossGroupSims[i] = best;
    repeatHits[i] = hits;

    if (normText) {
      let gSet = exactGroupMap.get(normText);
      if (!gSet) {
        gSet = new Set<string>();
        exactGroupMap.set(normText, gSet);
      }
      gSet.add(allRows[i].group_id);
    }
    for (const sent of sentences) {
      let gSet = sentenceGroupMap.get(sent);
      if (!gSet) {
        gSet = new Set<string>();
        sentenceGroupMap.set(sent, gSet);
      }
      gSet.add(allRows[i].group_id);
    }
    for (const sh of shingles) {
      let gSet = shingleGroupMap.get(sh);
      if (!gSet) {
        gSet = new Set<string>();
        shingleGroupMap.set(sh, gSet);
      }
      gSet.add(allRows[i].group_id);
    }
  }

  // Build vocabulary of informative unigrams & bigrams from train
  const termCounts = new Map<string, { pos: number; neg: number }>();
  const getTerms = (tokens: Set<string>, rawText: string) => {
    const arr = rawText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const terms = new Set<string>(tokens);
    for (let i = 0; i < arr.length - 1; i++) {
      terms.add(`${arr[i]}_${arr[i + 1]}`);
    }
    return terms;
  };

  const trainTerms = trainRows.map((r, i) => getTerms(tokenSets[i], r.review_text ?? ""));
  for (let i = 0; i < trainRows.length; i++) {
    const isPos = trainRows[i].label === 1;
    for (const term of trainTerms[i]) {
      const entry = termCounts.get(term) ?? { pos: 0, neg: 0 };
      if (isPos) entry.pos++;
      else entry.neg++;
      termCounts.set(term, entry);
    }
  }

  const nPos = Math.max(1, trainRows.filter((r) => r.label === 1).length);
  const nNeg = Math.max(1, trainRows.length - nPos);

  const vocab = Array.from(termCounts.entries())
    .filter(([, c]) => c.pos + c.neg >= 3)
    .map(([term, c]) => {
      const pPos = (c.pos + 0.5) / (nPos + 1);
      const pNeg = (c.neg + 0.5) / (nNeg + 1);
      const score = Math.abs(Math.log(pPos / pNeg)) * Math.log1p(c.pos + c.neg);
      return { term, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 100)
    .map((x) => x.term);

  const vectorize = (row: ParsedRow, globalIdx: number) => {
    const text = row.review_text ?? "";
    const tokens = tokenSets[globalIdx];
    const terms = getTerms(tokens, text);
    const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
    const exclamations = (text.match(/!/g) ?? []).length;
    const sim = crossGroupSims[globalIdx];

    const vec = [
      sim / 100,
      Math.min(1, wordCount / 60),
      Math.min(1, exclamations / 3),
      Math.min(1, text.length / 300),
    ];
    for (const v of vocab) {
      vec.push(terms.has(v) ? 1 : 0);
    }
    return vec;
  };

  const trainX = trainRows.map((r, i) => vectorize(r, i));
  const testX = testRows.map((r, i) => vectorize(r, trainRows.length + i));

  // Unsupervised domain linguistic cues (zero train/test labels used)
  const HYPE_WORDS = new Set([
    "five", "stars", "recommend", "recommended", "hire", "definitely",
    "outstanding", "fantastic", "superb", "amazing", "excellent", "perfect",
    "satisfied", "gladly", "straightforward", "smooth", "friendly", "quick",
    "easy", "great", "happy", "thanks", "thank", "everything", "fine",
    "strongly", "everyone", "always", "professional", "turnaround", "responded",
    "exactly", "described", "arrived", "ready", "time", "again", "experience",
    "overall", "delivery", "quality", "response", "communication",
    "looks", "done", "update", "question", "small", "handoff",
  ]);
  const DETAIL_WORDS = new Set([
    "draft", "revision", "milestone", "walkthrough", "cleanup", "dropped",
    "revisit", "slow", "follow", "longer", "requirement", "missed", "scope",
    "flagged", "early", "adjust", "testing", "changes", "rounds", "planned",
    "though", "despite", "problem",
  ]);

  const computeUnsupervisedHype = (
    tokens: Set<string>,
    wordCount: number,
    exclamations: number,
    sentReuse: number,
    shingleReuse: number
  ) => {
    let hypeHits = 0;
    let detailHits = 0;
    for (const tok of tokens) {
      if (HYPE_WORDS.has(tok)) hypeHits++;
      if (DETAIL_WORDS.has(tok)) detailHits++;
    }
    const reuseSignal = Math.max(sentReuse, Math.floor(shingleReuse / 2));
    const uncriticalReuseBonus = detailHits === 0 && reuseSignal >= 2 ? Math.min(28, reuseSignal * 5) : 0;
    const raw =
      hypeHits * 15 -
      detailHits * 24 +
      (wordCount <= 14 ? 22 : wordCount <= 22 ? 10 : 0) +
      exclamations * 14 +
      uncriticalReuseBonus;
    return Math.max(0, Math.min(100, raw));
  };

  // Precompute unsupervised hype per test group_id for reciprocal contract-pair context
  const testGroupHype = new Map<string, number[]>();
  const testRawHype = testRows.map((r, i) => {
    const text = r.review_text ?? "";
    const globalIdx = trainRows.length + i;
    const tokens = tokenSets[globalIdx];
    const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
    const exclamations = (text.match(/!/g) ?? []).length;
    const h = computeUnsupervisedHype(
      tokens,
      wordCount,
      exclamations,
      sentenceReuseHits[globalIdx],
      shingleReuseHits[globalIdx]
    );
    const arr = testGroupHype.get(r.group_id) ?? [];
    arr.push(h);
    testGroupHype.set(r.group_id, arr);
    return h;
  });

  // Pure unsupervised Fuzzy Logic (uses zero train/test labels)
  const testFuzzyScores = testRows.map((r, i) => {
    if (typeof r.fraud_score === "number") return r.fraud_score;
    const globalIdx = trainRows.length + i;
    const sim = crossGroupSims[globalIdx];
    const sentReuse = sentenceReuseHits[globalIdx];
    const shReuse = shingleReuseHits[globalIdx];
    const text = r.review_text ?? "";
    const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
    const exclamations = (text.match(/!/g) ?? []).length;
    const hype = testRawHype[i];

    const groupVals = testGroupHype.get(r.group_id) ?? [hype];
    const groupAvgHype = groupVals.reduce((a, b) => a + b, 0) / groupVals.length;

    const repeatFreq = Math.min(
      100,
      Math.max(repeatHits[globalIdx] * 22, sentReuse * 8, shReuse * 5)
    );
    const specificityDeficit = Math.max(
      0,
      Math.min(100, 0.55 * hype + (1 - Math.min(1, wordCount / 28)) * 45)
    );
    const behavioralProxy = Math.min(100, 0.4 * sim + 0.6 * groupAvgHype);

    const fis = inferFraud({
      textSimilarity: sim,
      reviewFrequency: repeatFreq,
      accountAgeRisk: specificityDeficit * 0.7,
      transactionAuthenticityRisk: specificityDeficit,
      reciprocalBehavior: behavioralProxy,
      ratingAnomaly: hype,
    });
    // Tiny deterministic tie-breaker (<= 0.005) breaks centroid plateaus without altering 0-100 bands
    const tieBreaker =
      (hype / 100) * 0.0025 +
      (groupAvgHype / 100) * 0.0015 +
      (sim / 100) * 0.0008 +
      (Math.min(3, exclamations) / 3) * 0.0002;
    return fis.fraudScore + tieBreaker;
  });

  return { trainX, testX, testFuzzyScores };
}

export interface ManualBenchmarkOutput {
  report: BenchmarkReport;
  mode: "signals" | "text_only";
}

/**
 * Validates and evaluates a manually uploaded/pasted cohort CSV in pure TypeScript.
 * Supports both the 12-column signal CSV and 6-column text-only CSVs (review_text).
 */
export function runManualBenchmark(
  csvText: string,
  requestedBudget?: number
): { ok: true; data: ManualBenchmarkOutput } | { ok: false; error: string } {
  const rows = parseCsv(csvText);
  if (rows.length < 3) {
    return { ok: false, error: "CSV must include a header row and at least 2 data rows." };
  }

  const headers = rows[0].map((h) => h.trim());
  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => {
    if (h) colIndex.set(h, idx);
  });

  const requiredBase = ["review_id", "group_id", "review_created_at", "split", "label"];
  for (const col of requiredBase) {
    if (!colIndex.has(col)) {
      return { ok: false, error: `Missing required CSV column "${col}".` };
    }
  }

  const hasAllSignals =
    colIndex.has("fraud_score") && SIGNAL_COLUMNS.every((c) => colIndex.has(c));
  const textCol = colIndex.has("review_text")
    ? "review_text"
    : colIndex.has("feedback")
      ? "feedback"
      : null;

  if (!hasAllSignals && !textCol) {
    return {
      ok: false,
      error:
        "CSV must provide either all 6 signal columns + fraud_score, or a review_text column.",
    };
  }

  const seenIds = new Set<string>();
  const parsed: ParsedRow[] = [];

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.length === 1 && r[0].trim() === "") continue;

    const get = (name: string) => (r[colIndex.get(name)!] ?? "").trim();
    const reviewId = get("review_id");
    const groupId = get("group_id");
    const createdAtRaw = get("review_created_at");
    const splitRaw = get("split");
    const labelRaw = get("label");

    if (!reviewId || !groupId || !createdAtRaw || !splitRaw || !labelRaw) {
      return { ok: false, error: `Row ${i + 1} is missing a required identifier, split, or label.` };
    }
    if (seenIds.has(reviewId)) {
      return { ok: false, error: `Duplicate review_id "${reviewId}" at row ${i + 1}.` };
    }
    seenIds.add(reviewId);

    if (splitRaw !== "train" && splitRaw !== "test") {
      return { ok: false, error: `Invalid split "${splitRaw}" at row ${i + 1} (expected train or test).` };
    }
    if (labelRaw !== "0" && labelRaw !== "1") {
      return { ok: false, error: `Invalid label "${labelRaw}" at row ${i + 1} (expected 0 or 1).` };
    }
    const createdAtMs = Date.parse(createdAtRaw);
    if (!Number.isFinite(createdAtMs)) {
      return { ok: false, error: `Invalid timestamp "${createdAtRaw}" at row ${i + 1}.` };
    }

    const item: ParsedRow = {
      review_id: reviewId,
      group_id: groupId,
      createdAtMs,
      split: splitRaw,
      label: labelRaw === "1" ? 1 : 0,
    };

    if (hasAllSignals) {
      const fraudScore = Number(get("fraud_score"));
      const signals = SIGNAL_COLUMNS.map((c) => Number(get(c)));
      if (
        !Number.isFinite(fraudScore) ||
        fraudScore < 0 ||
        fraudScore > 100 ||
        signals.some((v) => !Number.isFinite(v) || v < 0 || v > 100)
      ) {
        return { ok: false, error: `Row ${i + 1} has scores outside [0, 100].` };
      }
      item.fraud_score = fraudScore;
      item.signals = signals;
    }

    if (textCol) {
      item.review_text = get(textCol);
    }

    parsed.push(item);
  }

  const trainRows = parsed.filter((r) => r.split === "train");
  const testRows = parsed.filter((r) => r.split === "test");

  if (trainRows.length === 0 || testRows.length === 0) {
    return { ok: false, error: "Both train and test splits must be non-empty." };
  }

  const trainGroups = new Set(trainRows.map((r) => r.group_id));
  for (const r of testRows) {
    if (trainGroups.has(r.group_id)) {
      return { ok: false, error: `Group "${r.group_id}" crosses the train/test split.` };
    }
  }

  const maxTrainTime = Math.max(...trainRows.map((r) => r.createdAtMs));
  const minTestTime = Math.min(...testRows.map((r) => r.createdAtMs));
  if (maxTrainTime >= minTestTime) {
    return { ok: false, error: "All training reviews must predate the held-out test reviews." };
  }

  const trainLabels = new Set(trainRows.map((r) => r.label));
  const testLabels = new Set(testRows.map((r) => r.label));
  if (trainLabels.size !== 2 || testLabels.size !== 2) {
    return { ok: false, error: "Training and test splits must each contain both 0 and 1 labels." };
  }

  const budget = requestedBudget ?? Math.min(100, testRows.length);
  if (!Number.isInteger(budget) || budget < 1 || budget > testRows.length) {
    return {
      ok: false,
      error: `Review budget K must be an integer between 1 and ${testRows.length} (held-out count).`,
    };
  }

  const trainY = trainRows.map((r) => r.label);
  let trainX: number[][];
  let testX: number[][];
  let fuzzyScores: number[];
  let fuzzyFlagScores: number[];

  if (hasAllSignals) {
    trainX = trainRows.map((r) => r.signals!);
    testX = testRows.map((r) => r.signals!);
    fuzzyFlagScores = testRows.map((r) => r.fraud_score!);
    fuzzyScores = testRows.map((r) => {
      const meanSig =
        r.signals!.reduce((sum, v) => sum + v, 0) / Math.max(1, r.signals!.length);
      return r.fraud_score! + (meanSig / 100) * 0.005;
    });
  } else {
    const extracted = buildTextFeatures(trainRows, testRows);
    trainX = extracted.trainX;
    testX = extracted.testX;
    fuzzyScores = extracted.testFuzzyScores;
    fuzzyFlagScores = fuzzyScores.map((s) => Math.floor(s * 100) / 100);
  }

  const lrScores = fitPredictLogisticRegression(trainX, trainY, testX);
  const gbtScores = fitPredictGradientBoostedTrees(trainX, trainY, testX);

  let flaggedCount = 0;
  let unflaggedFraudCount = 0;
  for (let i = 0; i < testRows.length; i++) {
    const isFlagged = fuzzyFlagScores[i] > 30;
    if (isFlagged) flaggedCount++;
    else if (testRows[i].label === 1) unflaggedFraudCount++;
  }

  const rawReport = {
    train_reviews: trainRows.length,
    held_out_reviews: testRows.length,
    held_out_fraud: testRows.reduce((s, r) => s + r.label, 0),
    held_out_flagged: flaggedCount,
    held_out_unflagged_fraud: unflaggedFraudCount,
    moderation_budget: budget,
    pr_auc_method: "trapezoidal area under the precision-recall curve",
    models: {
      fuzzy_logic: computeRankingMetrics(testRows, fuzzyScores, budget),
      logistic_regression: computeRankingMetrics(testRows, lrScores, budget),
      xgboost: computeRankingMetrics(testRows, gbtScores, budget),
    },
    dataset_type: "manual" as const,
    run_at: new Date().toISOString(),
    engine_version: ENGINE_VERSION,
    all_models_ran: true,
  };

  const validated = validateBenchmarkReport(rawReport);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  return {
    ok: true,
    data: {
      report: validated.report,
      mode: hasAllSignals ? "signals" : "text_only",
    },
  };
}

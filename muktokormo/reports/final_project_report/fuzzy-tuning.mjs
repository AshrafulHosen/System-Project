
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const enginePath = resolve(process.argv[2] ?? "src/lib/reviews/fraud-detection/fuzzy-engine.ts");
const { inferFraud, RULES } = await import(pathToFileURL(enginePath));

const calm = {
  textSimilarity: 5,
  reviewFrequency: 5,
  accountAgeRisk: 5,
  transactionAuthenticityRisk: 5,
  reciprocalBehavior: 0,
  ratingAnomaly: 10,
};
const fixtures = [
  ["Ordinary baseline", {}, "likely_genuine"],
  ["Repeated text and unverified transaction", { textSimilarity: 95, transactionAuthenticityRisk: 100 }, "high_risk"],
  ["Reciprocal exchange with a burst", { reviewFrequency: 85, reciprocalBehavior: 90 }, "high_risk"],
  ["New account only", { accountAgeRisk: 100 }, "likely_genuine"],
  ["Moderate evidence across branches", { textSimilarity: 45, transactionAuthenticityRisk: 45, reciprocalBehavior: 45 }, "suspicious"],
  ["Weak transaction evidence only", { transactionAuthenticityRisk: 100 }, "suspicious"],
  ["Weak transaction evidence and account age", { accountAgeRisk: 100, transactionAuthenticityRisk: 100 }, "high_risk"],
];
const score = overrides => {
  const { fraudScore, classification } = inferFraud({ ...calm, ...overrides });
  return { score: fraudScore, category: classification };
};
const levels = [0, 25, 50, 75, 100];
const grid = [];
for (const text of levels) {
  for (const frequency of levels) {
    for (const age of levels) {
      for (const payment of levels) {
        grid.push({
          textSimilarity: text,
          reviewFrequency: frequency,
          accountAgeRisk: age,
          transactionAuthenticityRisk: payment,
          reciprocalBehavior: frequency,
          ratingAnomaly: text,
        });
      }
    }
  }
}
const curve = Array.from({ length: 101 }, (_, transactionAuthenticityRisk) => ({ transactionAuthenticityRisk }));
const scenarios = () => ({
  fixtures: fixtures.map(([name, input, expected]) => ({ name, expected, ...score(input) })),
  curve: curve.map(input => score(input).score),
  grid: grid.map(score),
});
const original = scenarios();
const rule = RULES.find(({ id }) => id === "C8");
assert.equal(rule?.then, "low");
let candidate;
try {
  // Change a single conclusion in memory. No project source or settings are written.
  rule.then = "medium";
  candidate = scenarios();
} finally {
  rule.then = "low";
}
for (const run of [original, candidate]) {
  for (const { name, expected, category } of run.fixtures) assert.equal(category, expected, name);
}
const counts = run => Object.fromEntries(
  ["likely_genuine", "suspicious", "high_risk"].map(category =>
    [category, run.grid.filter(result => result.category === category).length]),
);
console.log(JSON.stringify({
  original: { fixtures: original.fixtures, curve: original.curve, counts: counts(original) },
  candidate: { fixtures: candidate.fixtures, curve: candidate.curve, counts: counts(candidate) },
  changedCategories: original.grid.filter(({ category }, i) => category !== candidate.grid[i].category).length,
}, null, 2));


import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateBenchmarkReport } from "@/lib/reviews/fraud-detection/benchmark";
import { loadBenchmarkReport } from "@/lib/reviews/fraud-detection/benchmark-server";
import { runManualBenchmark } from "@/lib/reviews/fraud-detection/manual-benchmark";

const BASE_RAW = {
  train_reviews: 180,
  held_out_reviews: 120,
  held_out_fraud: 24,
  held_out_flagged: 20,
  held_out_unflagged_fraud: 8,
  moderation_budget: 25,
  pr_auc_method: "trapezoidal area under the precision-recall curve",
  models: {
    fuzzy_logic: {
      fraud_in_top_k: 21,
      precision_at_k: 0.84,
      recall_at_k: 0.875,
      pr_auc: 0.9236,
      tied_at_cutoff: 1,
    },
    logistic_regression: {
      fraud_in_top_k: 24,
      precision_at_k: 0.96,
      recall_at_k: 1.0,
      pr_auc: 1.0,
      tied_at_cutoff: 1,
    },
    xgboost: {
      fraud_in_top_k: 24,
      precision_at_k: 0.96,
      recall_at_k: 1.0,
      pr_auc: 1.0,
      tied_at_cutoff: 96,
    },
  },
  dataset_type: "measured" as const,
  run_at: "2026-12-06T17:50:00.000Z",
  engine_version: "mamdani-hfis-1.0",
  all_models_ran: true,
};

test("validateBenchmarkReport accepts valid full report and strips unexpected fields", () => {
  const withExtra = { ...BASE_RAW, raw_rows: [{ review_id: "secret" }] };
  const res = validateBenchmarkReport(withExtra);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.report.all_models_ran, true);
  assert.equal(res.report.is_partial, false);
  assert.equal(res.report.dataset_type, "measured");
  assert.equal("raw_rows" in res.report, false);
});

test("validateBenchmarkReport marks --skip-xgboost output as partial", () => {
  const partialRaw = {
    ...BASE_RAW,
    all_models_ran: undefined,
    models: {
      fuzzy_logic: BASE_RAW.models.fuzzy_logic,
      logistic_regression: BASE_RAW.models.logistic_regression,
    },
  };
  const res = validateBenchmarkReport(partialRaw);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.report.all_models_ran, false);
  assert.equal(res.report.is_partial, true);
  assert.equal(res.report.models.xgboost, undefined);
});

test("validateBenchmarkReport rejects invalid counts, mismatched all_models_ran, and missing dataset_type", () => {
  const badBudget = validateBenchmarkReport({ ...BASE_RAW, moderation_budget: 200 });
  assert.equal(badBudget.ok, false);

  const badFlag = validateBenchmarkReport({
    ...BASE_RAW,
    models: {
      fuzzy_logic: BASE_RAW.models.fuzzy_logic,
      logistic_regression: BASE_RAW.models.logistic_regression,
    },
    all_models_ran: true,
  });
  assert.equal(badFlag.ok, false);

  const missingDataset = validateBenchmarkReport({ ...BASE_RAW, dataset_type: undefined });
  assert.equal(missingDataset.ok, false);
});

test("loadBenchmarkReport handles missing, invalid JSON, slot mismatch, and valid files", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mk-bench-"));
  try {
    const missing = await loadBenchmarkReport("measured", path.join(tmpDir, "missing.json"));
    assert.equal(missing.status, "missing");

    const invalidPath = path.join(tmpDir, "invalid.json");
    await fs.writeFile(invalidPath, "{not-json", "utf8");
    const invalid = await loadBenchmarkReport("measured", invalidPath);
    assert.equal(invalid.status, "invalid");

    const demoInMeasuredPath = path.join(tmpDir, "demo.json");
    await fs.writeFile(
      demoInMeasuredPath,
      JSON.stringify({ ...BASE_RAW, dataset_type: "synthetic_demo" }),
      "utf8"
    );
    const mismatch = await loadBenchmarkReport("measured", demoInMeasuredPath);
    assert.equal(mismatch.status, "invalid");

    const validDemo = await loadBenchmarkReport("demo", demoInMeasuredPath);
    assert.equal(validDemo.status, "ready");
    if (validDemo.status === "ready") {
      assert.equal(validDemo.report.dataset_type, "synthetic_demo");
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("committed synthetic-demo-report.json validates cleanly", async () => {
  const res = await loadBenchmarkReport("demo");
  assert.equal(res.status, "ready");
  if (res.status === "ready") {
    assert.equal(res.report.dataset_type, "synthetic_demo");
    assert.equal(res.report.all_models_ran, true);
    assert.equal(res.report.moderation_budget, 25);
  }
});

test("runManualBenchmark evaluates 6-column text-only CSV with quoted fields", () => {
  const csv = [
    "review_id,group_id,review_created_at,split,label,review_text",
    'r1,g1,2025-01-01T00:00:00.000Z,train,0,"First draft needed cleanup, but final delivery was fine."',
    'r2,g1,2025-01-01T02:00:00.000Z,train,0,"Good experience overall, would book again."',
    'r3,g2,2025-01-02T00:00:00.000Z,train,1,"Outstanding service from start to finish. Five stars every time."',
    'r4,g2,2025-01-02T02:00:00.000Z,train,1,"Outstanding service from start to finish. Five stars every time."',
    'r5,g3,2025-02-01T00:00:00.000Z,test,0,"Replies were slow near the end, so I had to follow up."',
    'r6,g3,2025-02-01T02:00:00.000Z,test,0,"The draft needed some cleanup before handoff."',
    'r7,g4,2025-02-02T00:00:00.000Z,test,1,"Outstanding service from start to finish. Five stars every time."',
    'r8,g4,2025-02-02T02:00:00.000Z,test,1,"Excellent work. Fast delivery, great communication, highly recommended!"',
  ].join("\n");

  const res = runManualBenchmark(csv, 2);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.mode, "text_only");
  assert.equal(res.data.report.dataset_type, "manual");
  assert.equal(res.data.report.train_reviews, 4);
  assert.equal(res.data.report.held_out_reviews, 4);
  assert.equal(res.data.report.held_out_fraud, 2);
  assert.equal(res.data.report.moderation_budget, 2);
  assert.equal(res.data.report.all_models_ran, true);
});

test("runManualBenchmark evaluates 12-column signal CSV and rejects split leaks", async () => {
  const signalCsv = await fs.readFile(
    path.join(process.cwd(), "reports", "fraud-benchmark", "synthetic-cohort.csv"),
    "utf8"
  );
  const res = runManualBenchmark(signalCsv, 25);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.mode, "signals");
    assert.equal(res.data.report.held_out_reviews, 120);
  }

  const leakyCsv = [
    "review_id,group_id,review_created_at,split,label,review_text",
    "r1,g1,2025-01-01T00:00:00.000Z,train,0,ok",
    "r2,g2,2025-01-01T01:00:00.000Z,train,1,spam",
    "r3,g1,2025-02-01T00:00:00.000Z,test,0,ok",
    "r4,g3,2025-02-01T01:00:00.000Z,test,1,spam",
  ].join("\n");
  const leaky = runManualBenchmark(leakyCsv, 2);
  assert.equal(leaky.ok, false);
});

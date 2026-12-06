export type BenchmarkModelKey = "fuzzy_logic" | "logistic_regression" | "xgboost";
export type BenchmarkDatasetType = "measured" | "synthetic_demo" | "manual";

export interface BenchmarkModelMetrics {
  fraud_in_top_k: number;
  precision_at_k: number;
  recall_at_k: number;
  pr_auc: number;
  tied_at_cutoff: number;
}

export interface BenchmarkReport {
  train_reviews: number;
  held_out_reviews: number;
  held_out_fraud: number;
  held_out_flagged: number;
  held_out_unflagged_fraud: number;
  moderation_budget: number;
  pr_auc_method: string;
  models: {
    fuzzy_logic: BenchmarkModelMetrics;
    logistic_regression: BenchmarkModelMetrics;
    xgboost?: BenchmarkModelMetrics;
  };
  dataset_type: BenchmarkDatasetType;
  run_at: string;
  engine_version: string | null;
  all_models_ran: boolean;
  is_partial: boolean;
}

export type BenchmarkReportState =
  | { status: "ready"; report: BenchmarkReport }
  | { status: "missing"; report: null }
  | { status: "invalid"; report: null; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isUnitFloat(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function validateModelMetrics(
  raw: unknown,
  name: string,
  budget: number,
  heldOutReviews: number,
  heldOutFraud: number
): { ok: true; metrics: BenchmarkModelMetrics } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `Model "${name}" must be an object.` };
  }
  if (!isIntInRange(raw.fraud_in_top_k, 0, Math.min(budget, heldOutFraud))) {
    return { ok: false, error: `Model "${name}" has invalid fraud_in_top_k.` };
  }
  if (!isUnitFloat(raw.precision_at_k)) {
    return { ok: false, error: `Model "${name}" has invalid precision_at_k.` };
  }
  if (!isUnitFloat(raw.recall_at_k)) {
    return { ok: false, error: `Model "${name}" has invalid recall_at_k.` };
  }
  if (!isUnitFloat(raw.pr_auc)) {
    return { ok: false, error: `Model "${name}" has invalid pr_auc.` };
  }
  if (!isIntInRange(raw.tied_at_cutoff, 1, heldOutReviews)) {
    return { ok: false, error: `Model "${name}" has invalid tied_at_cutoff.` };
  }
  return {
    ok: true,
    metrics: {
      fraud_in_top_k: raw.fraud_in_top_k,
      precision_at_k: raw.precision_at_k,
      recall_at_k: raw.recall_at_k,
      pr_auc: raw.pr_auc,
      tied_at_cutoff: raw.tied_at_cutoff,
    },
  };
}

export interface ValidateBenchmarkOptions {
  fallbackDatasetType?: BenchmarkDatasetType;
  fallbackRunAt?: string;
  fallbackEngineVersion?: string | null;
}

/**
 * Validates an aggregate benchmark JSON payload produced by muktokormo_fraud_benchmark.py
 * (plus report metadata) and strips any unexpected or row-level fields.
 */
export function validateBenchmarkReport(
  raw: unknown,
  options: ValidateBenchmarkOptions = {}
): { ok: true; report: BenchmarkReport } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: "Benchmark report must be a JSON object." };
  }

  if (!isIntInRange(raw.train_reviews, 1, 10_000_000)) {
    return { ok: false, error: "Invalid train_reviews count." };
  }
  if (!isIntInRange(raw.held_out_reviews, 1, 10_000_000)) {
    return { ok: false, error: "Invalid held_out_reviews count." };
  }
  const heldOutReviews = raw.held_out_reviews;

  if (!isIntInRange(raw.held_out_fraud, 0, heldOutReviews)) {
    return { ok: false, error: "Invalid held_out_fraud count." };
  }
  const heldOutFraud = raw.held_out_fraud;

  if (!isIntInRange(raw.held_out_flagged, 0, heldOutReviews)) {
    return { ok: false, error: "Invalid held_out_flagged count." };
  }
  if (!isIntInRange(raw.held_out_unflagged_fraud, 0, heldOutFraud)) {
    return { ok: false, error: "Invalid held_out_unflagged_fraud count." };
  }
  if (!isIntInRange(raw.moderation_budget, 1, heldOutReviews)) {
    return { ok: false, error: "Invalid moderation_budget." };
  }
  const budget = raw.moderation_budget;

  if (typeof raw.pr_auc_method !== "string" || !raw.pr_auc_method.trim()) {
    return { ok: false, error: "Missing pr_auc_method." };
  }

  if (!isRecord(raw.models)) {
    return { ok: false, error: "Missing models object." };
  }

  const fuzzy = validateModelMetrics(
    raw.models.fuzzy_logic,
    "fuzzy_logic",
    budget,
    heldOutReviews,
    heldOutFraud
  );
  if (!fuzzy.ok) return fuzzy;

  const lr = validateModelMetrics(
    raw.models.logistic_regression,
    "logistic_regression",
    budget,
    heldOutReviews,
    heldOutFraud
  );
  if (!lr.ok) return lr;

  let xgbMetrics: BenchmarkModelMetrics | undefined;
  if (raw.models.xgboost !== undefined && raw.models.xgboost !== null) {
    const xgb = validateModelMetrics(
      raw.models.xgboost,
      "xgboost",
      budget,
      heldOutReviews,
      heldOutFraud
    );
    if (!xgb.ok) return xgb;
    xgbMetrics = xgb.metrics;
  }

  const allModelsRan = Boolean(xgbMetrics);
  if (typeof raw.all_models_ran === "boolean" && raw.all_models_ran !== allModelsRan) {
    return { ok: false, error: "all_models_ran does not match the evaluated models." };
  }

  const datasetType = raw.dataset_type ?? options.fallbackDatasetType;
  if (
    datasetType !== "measured" &&
    datasetType !== "synthetic_demo" &&
    datasetType !== "manual"
  ) {
    return {
      ok: false,
      error:
        "Invalid or missing dataset_type (expected 'measured', 'synthetic_demo', or 'manual').",
    };
  }

  const rawRunAt = raw.run_at ?? options.fallbackRunAt;
  if (typeof rawRunAt !== "string" || !rawRunAt.trim() || !Number.isFinite(Date.parse(rawRunAt))) {
    return { ok: false, error: "Invalid or missing run_at timestamp." };
  }

  let engineVersion: string | null = options.fallbackEngineVersion ?? null;
  if (raw.engine_version !== undefined && raw.engine_version !== null) {
    if (typeof raw.engine_version !== "string" || !raw.engine_version.trim()) {
      return { ok: false, error: "engine_version must be a non-empty string or null." };
    }
    engineVersion = raw.engine_version.trim();
  }

  return {
    ok: true,
    report: {
      train_reviews: raw.train_reviews,
      held_out_reviews: heldOutReviews,
      held_out_fraud: heldOutFraud,
      held_out_flagged: raw.held_out_flagged,
      held_out_unflagged_fraud: raw.held_out_unflagged_fraud,
      moderation_budget: budget,
      pr_auc_method: raw.pr_auc_method.trim(),
      models: {
        fuzzy_logic: fuzzy.metrics,
        logistic_regression: lr.metrics,
        ...(xgbMetrics ? { xgboost: xgbMetrics } : {}),
      },
      dataset_type: datasetType,
      run_at: new Date(rawRunAt).toISOString(),
      engine_version: engineVersion,
      all_models_ran: allModelsRan,
      is_partial: !allModelsRan,
    },
  };
}

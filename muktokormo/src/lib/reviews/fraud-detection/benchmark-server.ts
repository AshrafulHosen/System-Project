import fs from "node:fs/promises";
import path from "node:path";
import {
  validateBenchmarkReport,
  type BenchmarkReportState,
} from "./benchmark";

if (typeof window !== "undefined") {
  throw new Error("fraud-detection/benchmark-server.ts cannot be imported in browser code.");
}

export type BenchmarkSource = "measured" | "demo";

const DEFAULT_MEASURED_PATH = path.join(
  process.cwd(),
  "reports",
  "fraud-benchmark",
  "measured-report.json"
);

const DEFAULT_DEMO_PATH = path.join(
  process.cwd(),
  "reports",
  "fraud-benchmark",
  "synthetic-demo-report.json"
);

export function resolveBenchmarkPath(source: BenchmarkSource): string {
  if (source === "demo") {
    return process.env.FRAUD_BENCHMARK_DEMO_PATH?.trim() || DEFAULT_DEMO_PATH;
  }
  return process.env.FRAUD_BENCHMARK_REPORT_PATH?.trim() || DEFAULT_MEASURED_PATH;
}

/**
 * Loads and validates an aggregate fraud benchmark report from server-side storage.
 * Keeps measured cohort results strictly separate from synthetic demo fixtures.
 */
export async function loadBenchmarkReport(
  source: BenchmarkSource = "measured",
  customPath?: string
): Promise<BenchmarkReportState> {
  const filePath = customPath ?? resolveBenchmarkPath(source);
  let rawText: string;
  let mtimeIso: string;

  try {
    const [content, stat] = await Promise.all([
      fs.readFile(/*turbopackIgnore: true*/ filePath, "utf8"),
      fs.stat(/*turbopackIgnore: true*/ filePath),
    ]);
    rawText = content;
    mtimeIso = stat.mtime.toISOString();
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { status: "missing", report: null };
    }
    return {
      status: "invalid",
      report: null,
      error: "Failed to read the benchmark report from server storage.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ""));
  } catch {
    return {
      status: "invalid",
      report: null,
      error: "Benchmark report is not valid JSON.",
    };
  }

  const validated = validateBenchmarkReport(parsed, {
    fallbackRunAt: mtimeIso,
  });

  if (!validated.ok) {
    return {
      status: "invalid",
      report: null,
      error: validated.error,
    };
  }

  const expectedType = source === "demo" ? "synthetic_demo" : "measured";
  if (validated.report.dataset_type !== expectedType) {
    return {
      status: "invalid",
      report: null,
      error:
        source === "measured"
          ? "Measured report slot cannot serve non-measured dataset_type."
          : "Demo report slot must have dataset_type 'synthetic_demo'.",
    };
  }

  return { status: "ready", report: validated.report };
}

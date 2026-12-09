import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireFraudAdmin } from "@/lib/reviews/fraud-detection/server";
import {
  loadBenchmarkReport,
  type BenchmarkSource,
} from "@/lib/reviews/fraud-detection/benchmark-server";
import { runManualBenchmark } from "@/lib/reviews/fraud-detection/manual-benchmark";

export const runtime = "nodejs";
const MAX_MANUAL_CSV_BYTES = 25 * 1024 * 1024;

/**
 * GET /api/admin/reviews/fraud/benchmark?source=measured|demo
 * Returns the validated aggregate benchmark report from server-side storage.
 */
export async function GET(request: NextRequest) {
  const gate = await requireFraudAdmin();
  if (gate instanceof NextResponse) return gate;

  const rawSource = request.nextUrl.searchParams.get("source") ?? "measured";
  if (rawSource !== "measured" && rawSource !== "demo") {
    return NextResponse.json(
      { ok: false, error: "source must be 'measured' or 'demo'." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  const source: BenchmarkSource = rawSource;

  try {
    const result = await loadBenchmarkReport(source);
    if (result.status === "invalid") {
      return NextResponse.json(
        { ok: false, status: "invalid", error: result.error, report: null },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { ok: true, status: result.status, report: result.report },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error(
      "Fraud benchmark load failed:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { ok: false, error: "Failed to load the fraud benchmark report." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * POST /api/admin/reviews/fraud/benchmark
 * Evaluates a manually uploaded/pasted cohort CSV in-memory (no Python subprocess)
 * and returns only the validated aggregate BenchmarkReport.
 */
export async function POST(request: NextRequest) {
  const gate = await requireFraudAdmin();
  if (gate instanceof NextResponse) return gate;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const csv = typeof body.csv === "string" ? body.csv : "";
  if (!csv.trim()) {
    return NextResponse.json(
      { ok: false, error: "Please provide CSV content to evaluate." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (Buffer.byteLength(csv, "utf8") > MAX_MANUAL_CSV_BYTES) {
    return NextResponse.json(
      { ok: false, error: "CSV exceeds the 25 MB limit." },
      { status: 413, headers: { "Cache-Control": "no-store" } }
    );
  }

  let budget: number | undefined;
  if (body.budget !== undefined && body.budget !== null && body.budget !== "") {
    const parsedBudget = Number(body.budget);
    if (!Number.isInteger(parsedBudget) || parsedBudget < 1) {
      return NextResponse.json(
        { ok: false, error: "Review budget K must be a positive integer." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    budget = parsedBudget;
  }

  try {
    const result = runManualBenchmark(csv, budget);
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, status: "invalid", error: result.error, report: null },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        ok: true,
        status: "ready",
        mode: result.data.mode,
        report: result.data.report,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error(
      "Manual fraud benchmark failed:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json(
      { ok: false, error: "Failed to evaluate the manual dataset." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

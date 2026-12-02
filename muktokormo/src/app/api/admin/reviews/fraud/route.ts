import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { loadFraudQueue, requireFraudAdmin } from "@/lib/reviews/fraud-detection/server";

export const runtime = "nodejs";

const CLASSIFICATIONS = ["likely_genuine", "suspicious", "high_risk"];
const DIRECTIONS = ["client_to_freelancer", "freelancer_to_client"];
const STATUSES = ["pending_review", "verified_genuine", "confirmed_fraud", "dismissed", "not_queued"];

/**
 * GET /api/admin/reviews/fraud?classification=&direction=&verificationStatus=&minScore=
 * Analysed reviews with all six inputs, FIS outputs, fired rules, reasons and audit trail.
 */
export async function GET(request: NextRequest) {
  const gate = await requireFraudAdmin();
  if (gate instanceof NextResponse) return gate;
  const p = request.nextUrl.searchParams;
  const pick = (key: string, allowed: string[]) => {
    const value = p.get(key);
    return value && allowed.includes(value) ? value : null;
  };
  const rawScore = p.get("minScore");
  const minScore = rawScore === null || rawScore === "" ? null : Number(rawScore);
  if (minScore !== null && (!Number.isFinite(minScore) || minScore < 0 || minScore > 100)) {
    return NextResponse.json({ ok: false, error: "minScore must be between 0 and 100." }, { status: 400 });
  }
  try {
    const result = await loadFraudQueue({
      classification: pick("classification", CLASSIFICATIONS),
      direction: pick("direction", DIRECTIONS),
      verificationStatus: pick("verificationStatus", STATUSES),
      minScore,
    });
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Fraud queue failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "Failed to load the fraud queue." }, { status: 500 });
  }
}

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/payments/constants";
import { reanalyze, requireFraudAdmin } from "@/lib/reviews/fraud-detection/server";

export const runtime = "nodejs";

/**
 * POST /api/admin/reviews/fraud/reanalyze
 *   { reviewId }               re-run the engine on one review
 *   { unanalyzed: true, limit } analyse reviews that have no result yet (oldest first, max 500)
 */
export async function POST(request: NextRequest) {
  const gate = await requireFraudAdmin();
  if (gate instanceof NextResponse) return gate;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  if (body.reviewId !== undefined && !isUuid(body.reviewId)) {
    return NextResponse.json({ ok: false, error: "Invalid review id." }, { status: 400 });
  }
  if (!body.reviewId && body.unanalyzed !== true) {
    return NextResponse.json({ ok: false, error: "Provide reviewId or unanalyzed: true." }, { status: 400 });
  }
  try {
    const result = await reanalyze({
      reviewId: typeof body.reviewId === "string" ? body.reviewId : undefined,
      unanalyzed: body.unanalyzed === true,
      limit: Number(body.limit),
    });
    if (!result) return NextResponse.json({ ok: false, error: "Review not found." }, { status: 404 });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Fraud re-analysis failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "Re-analysis failed." }, { status: 500 });
  }
}

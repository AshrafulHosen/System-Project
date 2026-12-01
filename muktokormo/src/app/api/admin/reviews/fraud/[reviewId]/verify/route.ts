import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isUuid } from "@/lib/payments/constants";
import { requireFraudAdmin, verifyReview } from "@/lib/reviews/fraud-detection/server";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ reviewId: string }>;
}

/**
 * POST /api/admin/reviews/fraud/[reviewId]/verify
 *   { decision: "approve" | "override_genuine" | "hide_review" | "flag_account" | "dismiss", notes }
 * Appends an audited decision; hiding and restoring go through the moderation RPC.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const gate = await requireFraudAdmin();
  if (gate instanceof NextResponse) return gate;
  const { reviewId } = await context.params;
  if (!isUuid(reviewId)) return NextResponse.json({ ok: false, error: "Invalid review id." }, { status: 400 });
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  try {
    const result = await verifyReview(reviewId, gate, body.decision, body.notes);
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Fraud verification failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, error: "The decision could not be saved." }, { status: 500 });
  }
}

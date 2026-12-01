import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUserId } from "@/lib/milestones/server";
import { callReviewRpc } from "@/lib/reviews/server";
import { analyzeReview } from "./index";
import type {
  AdminDecision,
  FraudAnalysis,
  FraudContext,
  HistoricalReview,
  ReviewDirection,
  VerificationStatus,
} from "./types";

if (typeof window !== "undefined") {
  throw new Error("fraud-detection/server.ts cannot be imported in browser code.");
}

type Row = Record<string, unknown>;
type Db = ReturnType<typeof createAdminClient>;

/** Returns the caller's user id when they are an administrator, otherwise an error response. */
export async function requireFraudAdmin(): Promise<string | NextResponse> {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const { data: isAdmin, error } = await createAdminClient().rpc("is_admin", { uid: userId });
  if (error) return NextResponse.json({ ok: false, error: "Could not verify administrator access." }, { status: 500 });
  if (!isAdmin) return NextResponse.json({ ok: false, error: "Administrators only." }, { status: 403 });
  return userId;
}

const REVIEW_COLUMNS = "id, contract_id, review_type, reviewer_user_id, reviewee_user_id, overall_rating, feedback, created_at, moderation_status";
const HISTORY_LIMIT = 500;

const toHistorical = (r: Row): HistoricalReview => ({
  id: String(r.id),
  contractId: String(r.contract_id),
  reviewerUserId: String(r.reviewer_user_id),
  revieweeUserId: String(r.reviewee_user_id),
  rating: Number(r.overall_rating),
  text: String(r.feedback ?? ""),
  createdAt: String(r.created_at),
});

const directionOf = (type: unknown): ReviewDirection =>
  type === "FREELANCER_TO_CLIENT" ? "freelancer_to_client" : "client_to_freelancer";

async function must<T>(promise: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

/** Collects every input from platform records (never from the submitted form). */
export async function loadFraudContext(db: Db, reviewId: string): Promise<FraudContext | null> {
  const review = await must(db.from("reviews").select(REVIEW_COLUMNS).eq("id", reviewId).maybeSingle(), "review");
  if (!review) return null;
  const reviewer = String(review.reviewer_user_id);
  const reviewee = String(review.reviewee_user_id);
  const direction = directionOf(review.review_type);

  const [user, contract, byReviewer, toReviewee, ab, ba, clientRows, freelancerRows] = await Promise.all([
    must(db.from("users").select("created_at").eq("id", reviewer).maybeSingle(), "reviewer"),
    must(
      db.from("contracts")
        .select("id, proposal_id, status, payment_status, total_amount, start_date, released_at, client_id, freelancer_id, clients(user_id), freelancers(user_id), proposals(status)")
        .eq("id", String(review.contract_id))
        .maybeSingle(),
      "contract"
    ),
    must(db.from("reviews").select(REVIEW_COLUMNS).eq("reviewer_user_id", reviewer).order("created_at", { ascending: false }).limit(HISTORY_LIMIT), "reviewer history"),
    must(db.from("reviews").select(REVIEW_COLUMNS).eq("reviewee_user_id", reviewee).order("created_at", { ascending: false }).limit(HISTORY_LIMIT), "reviewee history"),
    must(db.from("reviews").select(REVIEW_COLUMNS).eq("reviewer_user_id", reviewer).eq("reviewee_user_id", reviewee), "pair a→b"),
    must(db.from("reviews").select(REVIEW_COLUMNS).eq("reviewer_user_id", reviewee).eq("reviewee_user_id", reviewer), "pair b→a"),
    must(db.from("clients").select("id, user_id").in("user_id", [reviewer, reviewee]), "clients"),
    must(db.from("freelancers").select("id, user_id").in("user_id", [reviewer, reviewee]), "freelancers"),
  ]);

  const one = <T,>(value: T | T[] | null | undefined): T | undefined => (Array.isArray(value) ? value[0] : value ?? undefined);
  const c = contract as Row | null;
  const clientUser = one(c?.clients as { user_id?: string } | { user_id?: string }[] | null)?.user_id;
  const freelancerUser = one(c?.freelancers as { user_id?: string } | { user_id?: string }[] | null)?.user_id;
  const proposalStatus = one(c?.proposals as { status?: string } | { status?: string }[] | null)?.status;
  const [expectedReviewer, expectedReviewee] = direction === "client_to_freelancer" ? [clientUser, freelancerUser] : [freelancerUser, clientUser];

  let releasedAmount = 0;
  if (c) {
    const ledger = await must(db.from("escrow_ledger").select("amount").eq("contract_id", String(c.id)).eq("entry_type", "RELEASE"), "ledger");
    releasedAmount = (ledger ?? []).reduce((sum, row) => sum + Number((row as Row).amount), 0);
  }

  const clientIds = new Map((clientRows ?? []).map((r) => [String((r as Row).user_id), String((r as Row).id)]));
  const freelancerIds = new Map((freelancerRows ?? []).map((r) => [String((r as Row).user_id), String((r as Row).id)]));
  let pairContracts = 0;
  for (const [clientUserId, freelancerUserId] of [[reviewer, reviewee], [reviewee, reviewer]]) {
    const clientId = clientIds.get(clientUserId);
    const freelancerId = freelancerIds.get(freelancerUserId);
    if (!clientId || !freelancerId) continue;
    const { count, error } = await db.from("contracts").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("freelancer_id", freelancerId);
    if (error) throw new Error(`pair contracts: ${error.message}`);
    pairContracts += count ?? 0;
  }

  const current = toHistorical(review as Row);
  return {
    review: { ...current, direction },
    reviewerCreatedAt: (user as Row | null)?.created_at ? String((user as Row).created_at) : null,
    transaction: {
      contractFound: Boolean(c),
      reviewerIsParty: Boolean(expectedReviewer) && expectedReviewer === reviewer,
      revieweeIsParty: Boolean(expectedReviewee) && expectedReviewee === reviewee,
      awarded: String(proposalStatus ?? "").toLowerCase() === "accepted",
      completed: String(c?.status ?? "").toLowerCase() === "completed" && String(c?.payment_status ?? "").toUpperCase() === "RELEASED",
      paymentStatus: c?.payment_status ? String(c.payment_status) : null,
      totalAmount: Number(c?.total_amount ?? 0),
      releasedAmount,
      startedAt: c?.start_date ? String(c.start_date) : null,
      releasedAt: c?.released_at ? String(c.released_at) : null,
    },
    reviewerReviews: (byReviewer ?? []).map((r) => toHistorical(r as Row)).filter((r) => r.id !== current.id),
    revieweeReviews: (toReviewee ?? []).map((r) => toHistorical(r as Row)).filter((r) => r.id !== current.id),
    pairReviews: [...(ab ?? []), ...(ba ?? [])].map((r) => toHistorical(r as Row)),
    pairContracts,
  };
}

/** Analyses one review, stores the result and queues it for an admin when flagged. */
export async function analyzeAndStore(reviewId: string): Promise<FraudAnalysis | null> {
  const db = createAdminClient();
  const ctx = await loadFraudContext(db, reviewId);
  if (!ctx) return null;
  const analysis = analyzeReview(ctx);
  const f = analysis.features;
  const saved = await must(
    db.from("review_fraud_analyses")
      .upsert(
        {
          review_id: reviewId,
          direction: analysis.direction,
          text_similarity_score: f.textSimilarity,
          review_frequency_score: f.reviewFrequency,
          account_age_risk_score: f.accountAgeRisk,
          transaction_authenticity_risk_score: f.transactionAuthenticityRisk,
          reciprocal_behavior_score: f.reciprocalBehavior,
          rating_anomaly_score: f.ratingAnomaly,
          content_transaction_risk: analysis.contentTransactionRisk,
          behavioral_risk: analysis.behavioralRisk,
          fraud_score: analysis.fraudScore,
          classification: analysis.classification,
          activated_rules: analysis.activatedRules,
          reasons: analysis.reasons,
          feature_evidence: analysis.evidence,
          engine_version: analysis.engineVersion,
          analyzed_at: new Date().toISOString(),
        },
        { onConflict: "review_id" }
      )
      .select("id")
      .single(),
    "save analysis"
  );

  if (analysis.classification !== "likely_genuine") {
    // Queue once; never overrides an earlier admin decision.
    const { count } = await db.from("review_fraud_verifications").select("id", { count: "exact", head: true }).eq("review_id", reviewId);
    if (!count) {
      // The partial unique index allows one queue row per review; a concurrent duplicate is harmless.
      const { error } = await db
        .from("review_fraud_verifications")
        .insert({ review_id: reviewId, analysis_id: (saved as Row).id, status: "pending_review" });
      if (error && error.code !== "23505") throw new Error(`queue review: ${error.message}`);
    }
  }
  return analysis;
}

/** Fire-and-log wrapper used by the review submission route: never blocks a review. */
export async function analyzeSubmittedReview(reviewId: unknown) {
  if (typeof reviewId !== "string") return;
  try {
    await analyzeAndStore(reviewId);
  } catch (error) {
    console.error("Review fraud analysis failed:", error instanceof Error ? error.message : error);
  }
}

/* --------------------------------------------------------------- admin queue */

export type QueueStatus = VerificationStatus | "not_queued";

export interface FraudQueueFilters {
  classification?: string | null;
  direction?: string | null;
  verificationStatus?: string | null;
  minScore?: number | null;
}

const ANALYSIS_COLUMNS =
  "id, review_id, direction, text_similarity_score, review_frequency_score, account_age_risk_score, transaction_authenticity_risk_score, reciprocal_behavior_score, rating_anomaly_score, content_transaction_risk, behavioral_risk, fraud_score, classification, activated_rules, reasons, feature_evidence, engine_version, analyzed_at";
const VERIFICATION_COLUMNS = "id, review_id, analysis_id, status, admin_decision, admin_notes, reviewed_by, reviewed_at, created_at";

function latestByReview(rows: Row[]) {
  const map = new Map<string, Row[]>();
  for (const row of rows) {
    const id = String(row.review_id);
    if (!map.has(id)) map.set(id, []);
    map.get(id)!.push(row);
  }
  for (const list of map.values()) list.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.status === "pending_review" ? -1 : 1));
  return map;
}

async function fetchAll(db: Db, table: string, columns: string) {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const data = await must(db.from(table).select(columns).order("id").range(from, from + 999), table);
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

export async function loadFraudQueue(filters: FraudQueueFilters) {
  const db = createAdminClient();
  const [analyses, verifications] = await Promise.all([
    fetchAll(db, "review_fraud_analyses", ANALYSIS_COLUMNS),
    fetchAll(db, "review_fraud_verifications", VERIFICATION_COLUMNS),
  ]);
  const history = latestByReview(verifications);
  const statusOf = (reviewId: string): QueueStatus => (history.get(reviewId)?.at(-1)?.status as VerificationStatus) ?? "not_queued";

  // Summary over every analysis, independent of filters.
  const summary = {
    totalAnalyzed: analyses.length,
    unanalyzedReviews: 0,
    byDirection: { client_to_freelancer: 0, freelancer_to_client: 0 } as Record<ReviewDirection, number>,
    highRiskPending: { client_to_freelancer: 0, freelancer_to_client: 0 } as Record<ReviewDirection, number>,
    suspiciousPending: { client_to_freelancer: 0, freelancer_to_client: 0 } as Record<ReviewDirection, number>,
    verifiedGenuine: { client_to_freelancer: 0, freelancer_to_client: 0 } as Record<ReviewDirection, number>,
    confirmedFraud: { client_to_freelancer: 0, freelancer_to_client: 0 } as Record<ReviewDirection, number>,
    dismissed: 0,
  };
  for (const a of analyses) {
    const direction = a.direction as ReviewDirection;
    const status = statusOf(String(a.review_id));
    summary.byDirection[direction] += 1;
    if (status === "pending_review" && a.classification === "high_risk") summary.highRiskPending[direction] += 1;
    if (status === "pending_review" && a.classification === "suspicious") summary.suspiciousPending[direction] += 1;
    if (status === "verified_genuine") summary.verifiedGenuine[direction] += 1;
    if (status === "confirmed_fraud") summary.confirmedFraud[direction] += 1;
    if (status === "dismissed") summary.dismissed += 1;
  }
  const { count: reviewCount } = await db.from("reviews").select("id", { count: "exact", head: true });
  summary.unanalyzedReviews = Math.max(0, (reviewCount ?? 0) - analyses.length);

  const filtered = analyses
    .filter((a) => !filters.classification || a.classification === filters.classification)
    .filter((a) => !filters.direction || a.direction === filters.direction)
    .filter((a) => !filters.verificationStatus || statusOf(String(a.review_id)) === filters.verificationStatus)
    .filter((a) => filters.minScore === null || filters.minScore === undefined || Number(a.fraud_score) >= filters.minScore)
    .sort((a, b) => Number(b.fraud_score) - Number(a.fraud_score) || String(b.analyzed_at).localeCompare(String(a.analyzed_at)))
    .slice(0, 200);

  const reviewIds = filtered.map((a) => String(a.review_id));
  const reviews = reviewIds.length
    ? ((await must(db.from("reviews").select(`${REVIEW_COLUMNS}, category_ratings, highlights, strengths, improvements`).in("id", reviewIds), "reviews")) as unknown as Row[])
    : [];
  const reviewById = new Map(reviews.map((r) => [String(r.id), r]));
  const userIds = [...new Set(reviews.flatMap((r) => [String(r.reviewer_user_id), String(r.reviewee_user_id)]))];
  const contractIds = [...new Set(reviews.map((r) => String(r.contract_id)))];
  const adminIds = [...new Set(verifications.map((v) => v.reviewed_by).filter(Boolean).map(String))];
  const [users, contracts] = await Promise.all([
    userIds.length || adminIds.length
      ? must(db.from("users").select("id, name, email, created_at").in("id", [...new Set([...userIds, ...adminIds])]), "users")
      : Promise.resolve([]),
    contractIds.length
      ? must(db.from("contracts").select("id, contract_code, status, payment_status, total_amount, released_amount, billing_mode, start_date, released_at, projects(title)").in("id", contractIds), "contracts")
      : Promise.resolve([]),
  ]);
  const userById = new Map(((users ?? []) as Row[]).map((u) => [String(u.id), u]));
  const contractById = new Map(((contracts ?? []) as Row[]).map((c) => [String(c.id), c]));
  const flaggedAccounts = new Set(
    verifications.filter((v) => v.admin_decision === "flag_account").map((v) => String(reviewById.get(String(v.review_id))?.reviewer_user_id ?? ""))
  );
  const person = (id: unknown) => {
    const u = userById.get(String(id));
    return u ? { id: String(u.id), name: String(u.name ?? ""), email: String(u.email ?? ""), createdAt: String(u.created_at ?? "") } : null;
  };

  const items = filtered.map((a) => {
    const review = reviewById.get(String(a.review_id));
    const contract = review ? contractById.get(String(review.contract_id)) : undefined;
    const project = contract ? (Array.isArray(contract.projects) ? contract.projects[0] : contract.projects) as Row | undefined : undefined;
    const trail = history.get(String(a.review_id)) ?? [];
    return {
      analysis: a,
      review: review ?? null,
      reviewer: review ? person(review.reviewer_user_id) : null,
      reviewee: review ? person(review.reviewee_user_id) : null,
      reviewerFlagged: review ? flaggedAccounts.has(String(review.reviewer_user_id)) : false,
      contract: contract ? { ...contract, project_title: project?.title ?? null, projects: undefined } : null,
      status: statusOf(String(a.review_id)),
      history: trail.map((v) => ({ ...v, reviewed_by_name: v.reviewed_by ? person(v.reviewed_by)?.name ?? null : null })),
    };
  });

  return { summary, items };
}

/* ------------------------------------------------------------ admin decisions */

export type VerifyAction = AdminDecision | "dismiss";
const ACTIONS: VerifyAction[] = ["approve", "override_genuine", "hide_review", "flag_account", "dismiss"];

export async function verifyReview(reviewId: string, adminUserId: string, action: unknown, notesInput: unknown) {
  if (!ACTIONS.includes(action as VerifyAction)) return { ok: false as const, status: 400, error: "Unknown decision." };
  const decision = action as VerifyAction;
  const notes = typeof notesInput === "string" ? notesInput.trim().slice(0, 2000) : "";
  const hides = decision === "hide_review" || decision === "flag_account";
  if (hides && notes.length < 10) {
    return { ok: false as const, status: 400, error: "Explain the decision in at least 10 characters; the note is audited and sent to the reviewer." };
  }

  const db = createAdminClient();
  const analysis = (await must(db.from("review_fraud_analyses").select("id, classification").eq("review_id", reviewId).maybeSingle(), "analysis")) as Row | null;
  if (!analysis) return { ok: false as const, status: 404, error: "This review has not been analysed yet." };
  const review = (await must(db.from("reviews").select("id, moderation_status").eq("id", reviewId).maybeSingle(), "review")) as Row | null;
  if (!review) return { ok: false as const, status: 404, error: "Review not found." };
  const trail = (await must(
    db.from("review_fraud_verifications").select("status, admin_decision, created_at").eq("review_id", reviewId).order("created_at", { ascending: false }).limit(1),
    "history"
  )) as Row[];
  const previous = trail[0];

  // Visibility changes go through the existing moderation RPC (audited, ratings recompute).
  if (hides && review.moderation_status === "VISIBLE") {
    const rpc = await callReviewRpc("moderate_review", {
      p_review_id: reviewId,
      p_admin_user_id: adminUserId,
      p_action: "HIDE",
      p_notes: `Fraud verification: ${notes}`.slice(0, 2000),
      p_report_id: null,
    });
    if (!rpc.ok) return { ok: false as const, status: rpc.status, error: rpc.error };
  }
  const restores = (decision === "approve" || decision === "override_genuine")
    && review.moderation_status === "HIDDEN"
    && (previous?.admin_decision === "hide_review" || previous?.admin_decision === "flag_account");
  if (restores) {
    const rpc = await callReviewRpc("moderate_review", {
      p_review_id: reviewId,
      p_admin_user_id: adminUserId,
      p_action: "RESTORE",
      p_notes: `Fraud verification overturned: ${notes || "verified as genuine"}`.slice(0, 2000),
      p_report_id: null,
    });
    if (!rpc.ok) return { ok: false as const, status: rpc.status, error: rpc.error };
  }

  const status: VerificationStatus = decision === "dismiss" ? "dismissed" : hides ? "confirmed_fraud" : "verified_genuine";
  const now = new Date().toISOString();
  const row = await must(
    db.from("review_fraud_verifications")
      .insert({
        review_id: reviewId,
        analysis_id: analysis.id,
        status,
        admin_decision: decision === "dismiss" ? null : decision,
        admin_notes: notes || null,
        reviewed_by: adminUserId,
        reviewed_at: now,
      })
      .select(VERIFICATION_COLUMNS)
      .single(),
    "record decision"
  );
  return { ok: true as const, verification: row, restored: restores };
}

/** Re-runs the engine on one review, or on up to `limit` reviews that have no analysis yet. */
export async function reanalyze(input: { reviewId?: string; unanalyzed?: boolean; limit?: number }) {
  if (input.reviewId) {
    const analysis = await analyzeAndStore(input.reviewId);
    return analysis ? { analyzed: 1, failed: 0 } : null;
  }
  const db = createAdminClient();
  const limit = Math.min(Math.max(Number(input.limit) || 100, 1), 500);
  const [reviews, analyzed] = await Promise.all([fetchAll(db, "reviews", "id, created_at"), fetchAll(db, "review_fraud_analyses", "review_id")]);
  const done = new Set(analyzed.map((a) => String(a.review_id)));
  // Oldest first so each review is judged against the history that existed before it.
  const todo = reviews.filter((r) => !done.has(String(r.id))).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).slice(0, limit);
  let ok = 0;
  let failed = 0;
  for (const r of todo) {
    try {
      await analyzeAndStore(String(r.id));
      ok += 1;
    } catch (error) {
      failed += 1;
      console.error("Re-analysis failed:", error instanceof Error ? error.message : error);
    }
  }
  return { analyzed: ok, failed, remaining: Math.max(0, reviews.length - done.size - todo.length) };
}

/**
 * Fuzzy review-fraud detection — end-to-end HTTP + database test (LOCAL Supabase only).
 *   node --env-file=.env.local tests/integration/review-fraud-api.mjs
 *   (Supabase env vars overridden to the local stack; TEST_BASE_URL → local Next server.)
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { verifyTestAdmin } from "./totp.mjs";

const BASE_URL = (process.env.TEST_BASE_URL || "http://localhost:3200").replace(/\/+$/, "");
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(SUPABASE_URL ?? ""), "Refusing to run against a non-local Supabase.");

const admin = createClient(SUPABASE_URL, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });
let passed = 0;
const pass = (m) => { passed += 1; console.log(`  PASS: ${m}`); };
const section = (t) => console.log(`\n=== ${t} ===`);

async function session(email, password, requireMfa = false) {
  const jar = new Map();
  const client = createServerClient(SUPABASE_URL, ANON, {
    cookies: {
      getAll: () => Array.from(jar.entries()).map(([name, value]) => ({ name, value })),
      setAll: (l) => l.forEach(({ name, value, options }) => (value === "" || options?.maxAge === 0 ? jar.delete(name) : jar.set(name, value))),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  if (requireMfa) await verifyTestAdmin(client);
  return { client, cookie: () => Array.from(jar.entries()).map(([n, v]) => `${n}=${v}`).join("; ") };
}

async function api(path, { method = "GET", s, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { ...(s ? { Cookie: s.cookie() } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* */ }
  return { status: res.status, json };
}

async function makeUser(role, { ageDays = 0 } = {}) {
  const email = `fr-${role}-${crypto.randomUUID().slice(0, 8)}@test.local`;
  const password = `Pw-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Fr ${role}` } });
  assert.ifError(error);
  const id = data.user.id;
  if (ageDays) await admin.from("users").update({ created_at: new Date(Date.now() - ageDays * 86400000).toISOString() }).eq("id", id);
  let profileId = null;
  if (role.startsWith("client")) profileId = (await admin.from("clients").insert({ user_id: id }).select("id").single()).data.id;
  if (role.startsWith("freelancer")) profileId = (await admin.from("freelancers").insert({ user_id: id }).select("id").single()).data.id;
  if (role === "admin") await admin.from("admins").insert({ user_id: id });
  return { id, email, password, profileId };
}

/** A completed contract; `paid` adds a real escrow payment with FUND and RELEASE ledger entries. */
async function completedContract(clientId, freelancerId, { amount = 20000, paid = true, durationMinutes = 60 * 24 * 10 } = {}) {
  const { data: pr } = await admin.from("projects").insert({ client_id: clientId, title: "Fraud test project", description: "Fuzzy fraud integration test", status: "completed" }).select("id").single();
  const { data: pp } = await admin.from("proposals").insert({ project_id: pr.id, freelancer_id: freelancerId, cover_letter: "c", bid_amount: amount, status: "accepted" }).select("id").single();
  const released = new Date(Date.now() - 60000);
  const started = new Date(released.getTime() - durationMinutes * 60000);
  const { data: ct, error } = await admin.from("contracts").insert({
    proposal_id: pp.id, total_amount: amount, project_id: pr.id, client_id: clientId, freelancer_id: freelancerId,
    status: "completed", payment_status: "RELEASED", work_status: "RELEASED",
    start_date: started.toISOString(), released_at: released.toISOString(),
  }).select("id").single();
  assert.ifError(error);
  if (paid) {
    const fee = Math.round(amount * 7) / 100;
    const { data: pay, error: payErr } = await admin.from("payments").insert({
      contract_id: ct.id, client_id: clientId, freelancer_id: freelancerId, amount, platform_fee: fee, freelancer_amount: amount - fee,
      transaction_id: `FR-TEST-${crypto.randomUUID()}`, status: "RELEASED",
    }).select("id").single();
    assert.ifError(payErr);
    for (const entry_type of ["FUND", "RELEASE"]) {
      const { error: lErr } = await admin.from("escrow_ledger").insert({
        payment_id: pay.id, contract_id: ct.id, entry_type, amount, platform_fee_amount: fee, freelancer_net_amount: amount - fee, description: "fraud test",
      });
      assert.ifError(lErr);
    }
  }
  return ct.id;
}

const toFreelancer = { work_quality: 5, communication: 5, technical_skills: 5, professionalism: 5, deadline_management: 5 };
const toClient = { communication: 4, requirement_clarity: 5, professionalism: 5, payment_reliability: 5, cooperation: 4 };
const COPIED = "Excellent work, highly recommended to everyone here.";

const analysisOf = async (reviewId) => (await admin.from("review_fraud_analyses").select("*").eq("review_id", reviewId).maybeSingle()).data;
const trailOf = async (reviewId) => (await admin.from("review_fraud_verifications").select("*").eq("review_id", reviewId).order("created_at")).data;

const run = async () => {
  section("Fixtures");
  const [veteranClient, freelancer, freshClient, f2, f3, adminU] = await Promise.all([
    makeUser("client-veteran", { ageDays: 500 }),
    makeUser("freelancer", { ageDays: 400 }),
    makeUser("client-fresh"),
    makeUser("freelancer-two", { ageDays: 300 }),
    makeUser("freelancer-three", { ageDays: 300 }),
    makeUser("admin"),
  ]);
  const genuineContract = await completedContract(veteranClient.profileId, freelancer.profileId);
  const fresh1 = await completedContract(freshClient.profileId, f2.profileId, { amount: 600, paid: false, durationMinutes: 20 });
  const fresh2 = await completedContract(freshClient.profileId, f3.profileId, { amount: 600, paid: false, durationMinutes: 20 });
  const [vc, fl, fc, ad] = await Promise.all([veteranClient, freelancer, freshClient, adminU].map((u) => session(u.email, u.password, u === adminU)));
  pass("veteran client with a paid contract; brand-new client with two tiny unpaid 20-minute contracts");

  section("Automatic analysis on submission (both directions)");
  let r = await api("/api/reviews", { method: "POST", s: vc, body: { contractId: genuineContract, categories: toFreelancer, feedback: "Delivered the dashboard early, explained every change and fixed two edge cases we missed." } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const genuineId = r.json.result.review_id;
  let a = await analysisOf(genuineId);
  assert.ok(a, "analysis stored");
  assert.equal(a.direction, "client_to_freelancer");
  assert.equal(a.classification, "likely_genuine", JSON.stringify(a));
  assert.equal(Number(a.transaction_authenticity_risk_score), 0);
  assert.equal((await trailOf(genuineId)).length, 0);
  pass(`client→freelancer review scored ${a.fraud_score} (likely genuine), not queued`);

  r = await api("/api/reviews", { method: "POST", s: fl, body: { contractId: genuineContract, categories: toClient, feedback: "Clear brief, quick answers on WhatsApp and payment released the same day." } });
  assert.equal(r.status, 200);
  a = await analysisOf(r.json.result.review_id);
  assert.equal(a.direction, "freelancer_to_client");
  assert.equal(a.classification, "likely_genuine");
  pass(`freelancer→client review analysed in the same engine (score ${a.fraud_score})`);

  r = await api("/api/reviews", { method: "POST", s: fc, body: { contractId: fresh1, categories: toFreelancer, feedback: COPIED } });
  assert.equal(r.status, 200);
  r = await api("/api/reviews", { method: "POST", s: fc, body: { contractId: fresh2, categories: toFreelancer, feedback: COPIED } });
  assert.equal(r.status, 200, "a suspicious review is still accepted (never auto-deleted)");
  const flaggedId = r.json.result.review_id;
  a = await analysisOf(flaggedId);
  assert.equal(Number(a.text_similarity_score), 100);
  assert.ok(Number(a.account_age_risk_score) >= 85);
  assert.ok(Number(a.transaction_authenticity_risk_score) >= 60, String(a.transaction_authenticity_risk_score));
  assert.equal(a.classification, "high_risk", JSON.stringify({ s: a.fraud_score, c1: a.content_transaction_risk }));
  assert.ok(a.activated_rules.some((x) => x.ruleId === "C1" || x.ruleId === "C4"));
  assert.ok(a.reasons.some((x) => x.startsWith("Text similarity is high")));
  const trail = await trailOf(flaggedId);
  assert.equal(trail.length, 1);
  assert.equal(trail[0].status, "pending_review");
  pass(`copied text + new account + unverified tiny contract → ${a.fraud_score} high risk, queued pending_review`);
  const visible = (await admin.from("reviews").select("moderation_status").eq("id", flaggedId).single()).data;
  assert.equal(visible.moderation_status, "VISIBLE");
  pass("flagged review stays visible until an admin decides");

  section("Admin queue & access control");
  assert.equal((await api("/api/admin/reviews/fraud", { s: fc })).status, 403);
  assert.equal((await api("/api/admin/reviews/fraud")).status, 401);
  assert.equal((await api(`/api/admin/reviews/fraud/${flaggedId}/verify`, { method: "POST", s: fc, body: { decision: "approve" } })).status, 403);
  assert.equal((await api("/api/admin/reviews/fraud/reanalyze", { method: "POST", s: fl, body: { unanalyzed: true } })).status, 403);
  pass("non-admins get 403 and signed-out visitors 401 on every fraud endpoint");

  r = await api("/api/admin/reviews/fraud?classification=high_risk&verificationStatus=pending_review&direction=client_to_freelancer&minScore=61", { s: ad });
  assert.equal(r.status, 200);
  const item = r.json.items.find((x) => x.analysis.review_id === flaggedId);
  assert.ok(item, "flagged review is in the filtered queue");
  assert.equal(item.status, "pending_review");
  for (const key of ["text_similarity_score", "review_frequency_score", "account_age_risk_score", "transaction_authenticity_risk_score", "reciprocal_behavior_score", "rating_anomaly_score", "content_transaction_risk", "behavioral_risk", "fraud_score"]) {
    assert.ok(item.analysis[key] !== undefined, key);
  }
  assert.ok(item.reviewer.name && item.contract);
  assert.ok(!r.json.items.some((x) => x.analysis.review_id === genuineId), "filters exclude the genuine review");
  assert.ok(r.json.summary.totalAnalyzed >= 4 && r.json.summary.highRiskPending.client_to_freelancer >= 1);
  pass("admin queue returns features, FIS outputs, rules, reasons, parties, contract and KPI summary");
  assert.equal((await api("/api/admin/reviews/fraud?minScore=500", { s: ad })).status, 400);
  pass("invalid minScore rejected");

  section("Verification, override and audit trail");
  r = await api(`/api/admin/reviews/fraud/${flaggedId}/verify`, { method: "POST", s: ad, body: { decision: "hide_review", notes: "short" } });
  assert.equal(r.status, 400);
  pass("hiding requires a 10+ character note");
  r = await api(`/api/admin/reviews/fraud/${flaggedId}/verify`, { method: "POST", s: ad, body: { decision: "hide_review", notes: "Identical copy-pasted praise from a one-hour-old account on an unpaid job." } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await admin.from("reviews").select("moderation_status").eq("id", flaggedId).single()).data.moderation_status, "HIDDEN");
  const { data: modEvents } = await admin.from("review_moderation_events").select("action").eq("review_id", flaggedId);
  assert.ok(modEvents.some((e) => e.action === "HIDE"));
  pass("confirm fraud & hide → review HIDDEN through the audited moderation RPC");

  r = await api(`/api/admin/reviews/fraud/${flaggedId}/verify`, { method: "POST", s: ad, body: { decision: "override_genuine", notes: "Customer confirmed by phone; template text is their habit." } });
  assert.equal(r.status, 200);
  assert.equal(r.json.restored, true);
  assert.equal((await admin.from("reviews").select("moderation_status").eq("id", flaggedId).single()).data.moderation_status, "VISIBLE");
  const fullTrail = await trailOf(flaggedId);
  assert.deepEqual(fullTrail.map((v) => v.status), ["pending_review", "confirmed_fraud", "verified_genuine"]);
  assert.ok(fullTrail.slice(1).every((v) => v.reviewed_by === adminU.id && v.reviewed_at));
  pass("override as genuine restores the review; audit trail keeps all three decisions");

  r = await api("/api/admin/reviews/fraud?verificationStatus=verified_genuine", { s: ad });
  assert.ok(r.json.items.some((x) => x.analysis.review_id === flaggedId && x.history.length === 3));
  pass("queue reflects the latest decision and returns the history");

  r = await api(`/api/admin/reviews/fraud/${genuineId}/verify`, { method: "POST", s: ad, body: { decision: "delete_everything" } });
  assert.equal(r.status, 400);
  pass("unknown decisions rejected");

  const { error: updErr } = await admin.from("review_fraud_verifications").update({ admin_notes: "tamper" }).eq("review_id", flaggedId);
  assert.ok(updErr && /append-only/.test(updErr.message));
  pass("audit trail is append-only, even for the service role");

  section("Re-analysis");
  r = await api("/api/admin/reviews/fraud/reanalyze", { method: "POST", s: ad, body: { reviewId: flaggedId } });
  assert.equal(r.status, 200);
  assert.equal(r.json.analyzed, 1);
  assert.equal((await trailOf(flaggedId)).length, 3, "re-analysis never overrides an admin decision");
  pass("single review re-analysed; admin decision preserved");

  const { data: raw } = await admin.from("reviews").insert({
    contract_id: fresh1, rating: 5, overall_rating: 5, feedback: COPIED, review_type: "FREELANCER_TO_CLIENT",
    reviewer_user_id: f2.id, reviewee_user_id: freshClient.id,
    category_ratings: { communication: 5, requirement_clarity: 5, professionalism: 5, payment_reliability: 5, cooperation: 5 },
  }).select("id").single();
  r = await api("/api/admin/reviews/fraud?verificationStatus=", { s: ad });
  assert.ok(r.json.summary.unanalyzedReviews >= 1);
  r = await api("/api/admin/reviews/fraud/reanalyze", { method: "POST", s: ad, body: { unanalyzed: true, limit: 500 } });
  assert.equal(r.status, 200);
  assert.ok(r.json.analyzed >= 1);
  a = await analysisOf(raw.id);
  assert.equal(a.direction, "freelancer_to_client");
  pass(`batch re-analysis picked up a review inserted outside the API (${a.classification}, ${a.fraud_score})`);

  section("Row-level security");
  const asClient = await fc.client.from("review_fraud_analyses").select("id");
  assert.equal((asClient.data ?? []).length, 0);
  const asAdmin = await ad.client.from("review_fraud_analyses").select("id").eq("review_id", flaggedId);
  assert.equal(asAdmin.data.length, 1);
  const write = await ad.client.from("review_fraud_verifications").insert({ review_id: flaggedId, analysis_id: a.id, status: "dismissed", reviewed_at: new Date().toISOString() });
  assert.ok(write.error, "browser sessions cannot write, even as admin");
  pass("only admins can read; nobody writes from the browser");

  section("Fraud detection benchmark endpoint");
  r = await api("/api/admin/reviews/fraud/benchmark");
  assert.equal(r.status, 401);
  r = await api("/api/admin/reviews/fraud/benchmark", { s: fc });
  assert.equal(r.status, 403);
  r = await api("/api/admin/reviews/fraud/benchmark?source=invalid", { s: ad });
  assert.equal(r.status, 400);
  r = await api("/api/admin/reviews/fraud/benchmark?source=measured", { s: ad });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.status, "missing");
  r = await api("/api/admin/reviews/fraud/benchmark?source=demo", { s: ad });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.status, "ready");
  assert.equal(r.json.report.dataset_type, "synthetic_demo");
  assert.equal(r.json.report.all_models_ran, true);
  pass("benchmark endpoint enforces admin auth and separates measured vs demo reports");

  console.log(`\nALL ${passed} REVIEW FRAUD CHECKS PASSED`);
};

run().catch((e) => { console.error("\nFAILED:", e?.message || e); process.exit(1); });

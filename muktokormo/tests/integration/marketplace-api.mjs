import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const baseUrl = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3327";
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
for (const url of [supabaseUrl, baseUrl]) {
  assert.ok(url && /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(url), "Use disposable local services.");
}
assert.ok(anonKey && serviceKey, "Local Supabase credentials are required.");
const admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

async function session(role) {
  const email = `marketplace-${randomUUID()}@example.test`;
  const password = `Test-${randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { role, full_name: `Marketplace test ${role}`, skills: ["TypeScript"] },
  });
  assert.ifError(error);
  const cookies = new Map();
  const db = createServerClient(supabaseUrl, anonKey, { cookies: {
    getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
    setAll: (updates) => {
      for (const { name, value } of updates) {
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
    },
  } });
  assert.ifError((await db.auth.signInWithPassword({ email, password })).error);
  return { userId: data.user.id, db, cookies };
}

async function request(actor, path, method = "GET", body, expected = 200) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      Cookie: Array.from(actor.cookies, ([key, value]) => `${key}=${value}`).join("; "),
      ...(body ? { "Content-Type": "application/json", Origin: new URL(baseUrl).origin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  assert.equal(response.status, expected, `${path} returned ${JSON.stringify(result)}`);
  return result;
}

const [client, worker, secondWorker] = await Promise.all([session("client"), session("freelancer"), session("freelancer")]);
const { data: clientProfile, error: clientError } = await client.db.from("clients").select("id").eq("user_id", client.userId).single();
assert.ifError(clientError);
const { data: project, error: projectError } = await client.db.from("projects").insert({
  client_id: clientProfile.id, title: `Marketplace API fixture ${randomUUID()}`,
  description: "Deliver a tested TypeScript interface for the marketplace.",
  status: "open", budget_min: 900, budget_max: 1200, skills_required: ["TypeScript"],
  screening_questions: ["How do you verify your work?"],
}).select("id").single();
assert.ifError(projectError);
const proposalData = {
  jobId: project.id, coverLetter: "I will test the interface with realistic fixtures.",
  bidAmountBdt: 1000, deliveryDays: 6, biddingType: "PROJECT",
  screeningAnswers: ["I will run a browser walkthrough."],
};
const first = await request(worker, "/api/proposals", "POST", proposalData, 201);
const second = await request(secondWorker, "/api/proposals", "POST", proposalData, 201);
await request(client, `/api/proposals/${first.id}`, "PATCH", { action: "shortlist" });
const award = await request(client, `/api/proposals/${first.id}`, "PATCH", { action: "accept" });
assert.equal((await request(client, `/api/proposals/${first.id}`, "PATCH", { action: "accept" })).contractId, award.contractId);
const secondProposal = await secondWorker.db.from("proposals").select("status").eq("id", second.id).single();
assert.ifError(secondProposal.error);
assert.equal(secondProposal.data.status, "rejected");

const contractPath = `/api/contracts/${award.contractId}`;
assert.equal((await request(client, contractPath)).contract.stage, "PENDING_ACCEPTANCE");
assert.match((await request(client, "/api/payments/initiate", "POST", { contractId: award.contractId }, 409)).error, /Only active contracts/);
await request(secondWorker, contractPath + "/accept", "POST", { version: 1 }, 404);
await request(worker, contractPath + "/accept", "POST", { version: 1 });
const agreement = await request(client, contractPath);
assert.equal(agreement.contract.stage, "ACTIVE");
assert.ok(agreement.contract.agreement.freelancerAcceptedAt);

const amendment = await request(worker, contractPath + "/changes", "POST", {
  action: "request", version: 1, scope: "Deliver a tested, keyboard-accessible TypeScript interface.", deadline: null,
});
await request(client, contractPath + "/changes", "POST", { action: "accept", version: 1, changeId: amendment.id });
const amended = await request(worker, contractPath);
assert.equal(amended.contract.agreement.version, 2);
assert.equal(amended.agreementChanges[0].status, "accepted");
assert.ok(amended.contract.activityLogs.some(({ action }) => action === "Agreement change accepted"));
console.log("PASS marketplace HTTP workflow through publication, hiring, funding gate, acceptance, and agreement changes.");

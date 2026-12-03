import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { totp } from "./totp.mjs";

const app = new URL(process.env.TEST_BASE_URL ?? "http://localhost:3200");
const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://localhost:54321");
for (const url of [app, supabase]) assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Use a local disposable stack.");
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
assert.ok(anon && key, "Local Supabase keys are required.");
const operator = createClient(supabase.origin, key, { auth: { persistSession: false, autoRefreshToken: false } });

function browser() {
  const jar = new Map();
  const client = createServerClient(supabase.origin, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (values) => values.forEach(({ name, value, options }) => {
        if (!value || options?.maxAge === 0) jar.delete(name);
        else jar.set(name, value);
      }),
    },
  });
  async function request(path, { body, headers, redirect = "manual" } = {}) {
    const response = await fetch(new URL(path, app), {
      method: body ? "POST" : "GET", redirect,
      headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body ? { "content-type": "application/json", origin: app.origin } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const entry of response.headers.getSetCookie()) {
      const cookie = entry.split(";", 1)[0];
      const eq = cookie.indexOf("=");
      const name = cookie.slice(0, eq);
      const value = cookie.slice(eq + 1);
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return response;
  }
  return { client, request };
}

async function fixture(role) {
  const email = `account-${role}-${randomUUID()}@example.test`;
  const password = `Mk-${randomUUID()}`;
  const { data, error } = await operator.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { role } });
  assert.ifError(error);
  if (role === "admin") assert.ifError((await operator.from("admins").insert({ user_id: data.user.id })).error);
  return { email, password, id: data.user.id };
}

const client = await fixture("client");
const staff = await fixture("admin");
const ordinary = browser();
const admin = browser();
const apiLogin = (session, { email, password }) => session.request("/api/account/login", { body: { email, password } });
const expect = async (pending, status) => {
  const response = await pending;
  assert.equal(response.status, status, response.status === status ? undefined : await response.text());
  return response;
};

await expect(ordinary.request("/api/account/login", { body: { email: client.email, password: client.password }, headers: { origin: "https://untrusted.example" } }), 403);
const invalid = { email: `unknown-${randomUUID()}@example.test`, password: "incorrect-password" };
for (let i = 0; i < 5; i++) await expect(apiLogin(ordinary, invalid), 401);
const throttled = await expect(apiLogin(ordinary, invalid), 429);
assert.ok(Number(throttled.headers.get("retry-after")) > 0);

await expect(apiLogin(ordinary, client), 200);
await expect(ordinary.request("/api/admin/payments"), 403);
const notices = await (await expect(ordinary.request("/api/notifications"), 200)).json();
assert.ok(notices.notifications.some((item) => item.event_key.startsWith("security:") && item.message.includes("browser")));
const first = await expect(apiLogin(admin, staff), 200);
assert.equal((await first.json()).destination, "/dashboard/settings/security");
await expect(admin.request("/api/admin/payments"), 401);
const enrollment = await (await expect(admin.request("/api/account/mfa", { body: { action: "enroll" } }), 200)).json();
assert.ok(Buffer.from(enrollment.qr.split(",")[1], "base64").toString("utf8").includes("<svg"));
const correct = totp(enrollment.secret);
await expect(admin.request("/api/account/mfa", { body: { action: "verify", factorId: enrollment.id, code: correct === "000000" ? "000001" : "000000" } }), 400);
await expect(admin.request("/api/account/mfa", { body: { action: "verify", factorId: enrollment.id, code: totp(enrollment.secret) } }), 200);
assert.equal((await admin.client.rpc("account_access")).data.status, "active");
await expect(admin.request("/api/admin/disputes"), 200);

const second = browser();
await expect(apiLogin(second, client), 200);
const { data: other } = await ordinary.client.rpc("list_account_sessions");
const secondSession = other.find((session) => !session.is_current);
assert.ok(secondSession);
const { data: { session: secondTokens } } = await second.client.auth.getSession();
await expect(ordinary.request("/api/account/sessions", { body: { sessionId: secondSession.id } }), 200);
await expect(second.request("/api/notifications"), 401);
const detached = createClient(supabase.origin, anon, { auth: { persistSession: false, autoRefreshToken: false } });
assert.ok((await detached.auth.refreshSession({ refresh_token: secondTokens.refresh_token })).error);

const third = browser();
await expect(apiLogin(third, client), 200);
await expect(ordinary.request("/api/account/sessions", { body: { scope: "others" } }), 200);
await expect(third.request("/api/notifications"), 401);
await expect(ordinary.request("/api/notifications"), 200);

const disposableDb = process.env.TEST_SUPABASE_DB_CONTAINER;
if (disposableDb) {
  assert.match(disposableDb, /^supabase_db_[a-z0-9_]+_security_disposable$/);
  assert.match(client.id, /^[0-9a-f-]{36}$/);
  const { data: expiredLink, error } = await operator.auth.admin.generateLink({ type: "recovery", email: client.email });
  assert.ifError(error);
  const expired = spawnSync("docker", ["exec", "-i", disposableDb, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
    input: `UPDATE auth.users SET recovery_sent_at = now() - interval '2 hours' WHERE id = '${client.id}';`, encoding: "utf8",
  });
  assert.equal(expired.status, 0, expired.stderr);
  const expiredPath = `/auth/callback?type=recovery&token_hash=${encodeURIComponent(expiredLink.properties.hashed_token)}`;
  assert.match((await expect(browser().request(expiredPath), 307)).headers.get("location"), /link=invalid$/);
}

const { data: link, error: linkError } = await operator.auth.admin.generateLink({ type: "recovery", email: client.email });
assert.ifError(linkError);
const recoveryPath = `/auth/callback?type=recovery&token_hash=${encodeURIComponent(link.properties.hashed_token)}`;
const recovery = browser();
assert.match((await expect(recovery.request(recoveryPath), 307)).headers.get("location"), /settings\/security$/);
assert.match((await expect(browser().request(recoveryPath), 307)).headers.get("location"), /link=invalid$/);
const changed = await expect(recovery.request("/api/account/password", { body: { password: `Mk-${randomUUID()}` } }), 200);
assert.equal((await changed.json()).signedOut, true);
await expect(ordinary.request("/api/notifications"), 401);

const marketplace = await fixture("freelancer");
const enrolled = browser();
await expect(apiLogin(enrolled, marketplace), 200);
const setup = await (await expect(enrolled.request("/api/account/mfa", { body: { action: "enroll" } }), 200)).json();
await expect(enrolled.request("/api/account/mfa", { body: { action: "verify", factorId: setup.id, code: totp(setup.secret) } }), 200);
await expect(enrolled.request("/api/notifications"), 200);
const withoutSecondFactor = browser();
assert.equal((await (await expect(apiLogin(withoutSecondFactor, marketplace), 200)).json()).destination, "/dashboard/settings/security");
await expect(withoutSecondFactor.request("/api/notifications"), 401);

await expect(enrolled.request("/api/account/sessions", { body: { scope: "global" } }), 200);
await expect(enrolled.request("/api/notifications"), 401);
await expect(withoutSecondFactor.request("/api/notifications"), 401);
console.log("Account security integration checks passed.");

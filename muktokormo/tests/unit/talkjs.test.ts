import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { getTalkJsConfig, saveTalkJsResource, signTalkJsUserToken } from "@/lib/talkjs-server";

const appId = "test-app";
const secret = "locally-generated-test-value";
const environment = {
  NEXT_PUBLIC_TALKJS_APP_ID: appId,
  TALKJS_SECRET_KEY: secret,
  TALKJS_BROWSER_SYNC_DISABLED: "true",
};

function verifyToken(token: string) {
  const [header, payload, signature] = token.split(".");
  assert.equal(signature, createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url"));
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

test("TalkJS needs the app ID, server key, and server-managed chat configuration", () => {
  assert.equal(getTalkJsConfig({ ...environment, TALKJS_SECRET_KEY: "" }), null);
  assert.equal(getTalkJsConfig({ ...environment, TALKJS_BROWSER_SYNC_DISABLED: "false" }), null);
  assert.equal(getTalkJsConfig({ ...environment, NEXT_PUBLIC_TALKJS_APP_ID: "" }), null);
  assert.deepEqual(getTalkJsConfig(environment), { appId, secret });
});

test("the browser token belongs to exactly the authorized TalkJS user", () => {
  const config = getTalkJsConfig(environment);
  assert.ok(config);
  const claims = verifyToken(signTalkJsUserToken(config, "client-test-user"));
  assert.equal(claims.iss, appId);
  assert.equal(claims.sub, "client-test-user");
  assert.equal(claims.tokenType, "user");
  assert.equal(claims.exp - claims.iat, 300);
});

test("provider provisioning uses a short-lived server token", async (context) => {
  const config = getTalkJsConfig(environment);
  assert.ok(config);
  const request = context.mock.method(globalThis, "fetch", async (input: string, options: RequestInit) => {
    assert.equal(input, "https://api.talkjs.com/v1/test-app/conversations/contract%2Ftest");
    assert.equal(options.method, "PUT");
    assert.equal(options.redirect, "error");
    const authorization = new Headers(options.headers).get("Authorization");
    assert.ok(authorization?.startsWith("Bearer "));
    const claims = verifyToken(authorization.slice("Bearer ".length));
    assert.equal(claims.iss, appId);
    assert.equal(claims.tokenType, "admin");
    assert.equal(claims.sub, undefined);
    assert.equal(claims.exp - claims.iat, 30);
    assert.deepEqual(JSON.parse(String(options.body)), { participants: { "client-test-user": { access: "ReadWrite" } } });
    return Response.json({});
  });

  await saveTalkJsResource(config, "conversations", "contract/test", { participants: { "client-test-user": { access: "ReadWrite" } } });
  assert.equal(request.mock.calls.length, 1);
});

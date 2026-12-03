import assert from "node:assert/strict";
import test from "node:test";
import { allowsApiMutation, publicOrigin, readSecurityInput, safeDestination, validNewPassword } from "../../src/lib/security/request";
import { matchesProjectFileContent } from "../../src/lib/project-files/content";

test("browser mutations require the canonical origin and payment callbacks still work", () => {
  const origin = "https://market.example";
  const request = (path: string, headers: HeadersInit) => new Request(`${origin}${path}`, { method: "POST", headers });
  assert.equal(allowsApiMutation(request("/api/account/login", { origin }), origin), true);
  assert.equal(allowsApiMutation(request("/api/account/login", { origin: "https://other.example" }), origin), false);
  assert.equal(allowsApiMutation(request("/api/account/sessions", { "sec-fetch-site": "cross-site" }), origin), false);
  assert.equal(allowsApiMutation(request("/api/account/sessions", { "sec-fetch-site": "same-site" }), origin), false);
  assert.equal(allowsApiMutation(request("/api/payments/ipn", { origin: "https://gateway.example" }), origin), true);
});

test("development recognizes the browser's loopback host when Next normalizes the URL", () => {
  const previous = process.env.NODE_ENV;
  Reflect.set(process.env, "NODE_ENV", "development");
  try {
    const request = (origin: string) => new Request("http://localhost:3000/api/account/login", {
      method: "POST", headers: { host: "127.0.0.1:3000", origin },
    });
    assert.equal(allowsApiMutation(request("http://127.0.0.1:3000"), "https://preview.example"), true);
    assert.equal(allowsApiMutation(request("https://untrusted.example"), "https://preview.example"), false);
    assert.equal(allowsApiMutation(request("https://preview.example"), "https://preview.example"), true);
    const tunnel = new Request("http://localhost:3000/auth/callback", {
      headers: { host: "localhost:3000", "x-forwarded-host": "preview.example" },
    });
    assert.equal(publicOrigin(tunnel, "https://preview.example"), "https://preview.example");
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", previous);
  }
});

test("login destinations must be local paths", () => {
  assert.equal(safeDestination("/contracts/abc?view=details"), "/contracts/abc?view=details");
  for (const bad of ["https://example.com", "//example.com", "/\\example.com", "/\n/example.com"]) {
    assert.equal(safeDestination(bad), null);
  }
});

test("account requests require bounded, well-formed JSON objects", async () => {
  const request = (body: string, type = "application/json") => new Request("https://market.example/api/account", {
    method: "POST", headers: { "content-type": type }, body,
  });
  assert.deepEqual(await readSecurityInput(request('{"ok":true}')), { ok: true });
  assert.equal(await readSecurityInput(request("[true]")), null);
  assert.equal(await readSecurityInput(request("{invalid")), null);
  assert.equal(await readSecurityInput(request('{"ok":true}', "text/plain")), null);
  assert.equal(await readSecurityInput(request(JSON.stringify({ data: "a".repeat(4096) }))), null);
});

test("new passwords account for the provider's byte limit", () => {
  assert.equal(validNewPassword("a".repeat(11)), false);
  assert.equal(validNewPassword("a".repeat(12)), true);
  assert.equal(validNewPassword("a".repeat(72)), true);
  assert.equal(validNewPassword("ক".repeat(25)), false);
});

test("project file format checks use bytes instead of the declared MIME type", () => {
  const encode = (s: string) => new TextEncoder().encode(s);
  assert.equal(matchesProjectFileContent(encode("%PDF-1.7"), "pdf"), true);
  assert.equal(matchesProjectFileContent(encode("<svg>"), "pdf"), false);
  assert.equal(matchesProjectFileContent(encode("RIFF1234WEBP"), "webp"), true);
  assert.equal(matchesProjectFileContent(encode("RIFF1234WAVE"), "webp"), false);
  assert.equal(matchesProjectFileContent(encode("name,rate\nTest,100"), "csv"), true);
  assert.equal(matchesProjectFileContent(new Uint8Array([0xff, 0x00]), "txt"), false);
});

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";

function fingerprint(scope: string, value: string) {
  const secret = process.env.SECURITY_HMAC_SECRET;
  if (!secret || secret.length < 32) throw new Error("SECURITY_HMAC_SECRET must be configured.");
  return createHmac("sha256", secret).update(`${scope}:${value}`).digest("hex");
}

export async function recordSecurityEvent(kind: string, userId?: string) {
  try {
    const { error } = await createAdminClient().rpc("record_security_event", {
      p_kind: kind,
      p_user_id: userId ?? null,
    });
    if (error) console.error("Account security event write failed", kind, error.code);
  } catch {
    console.error("Account security event write failed", kind);
  }
}

export async function recordAccountLogin(userId: string) {
  try {
    const store = await cookies();
    const name = "mk-account-browser";
    const prior = store.get(name)?.value;
    const device = prior && /^[A-Za-z0-9_-]{32}$/.test(prior) ? prior : randomBytes(24).toString("base64url");
    const { error } = await createAdminClient().rpc("record_account_login", {
      p_user_id: userId,
      p_device_hash: fingerprint("device", `${userId}:${device}`),
    });
    if (error) {
      console.error("Account sign-in event write failed", error.code);
      return;
    }
    store.set(name, device, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 90 * 86400,
    });
  } catch {
    console.error("Account sign-in event write failed");
  }
}

export async function securityLimit(request: Request, purpose: string, subject: string, limit: number, window: number, progressive = false) {
  const db = createAdminClient();
  async function consume(scope: string, value: string, ceiling: number, slow: boolean) {
    const { data, error } = await db.rpc("consume_security_limit", {
      p_key: `${purpose}:${scope}:${fingerprint(scope, value)}`,
      p_window: window,
      p_limit: ceiling,
      p_progressive: slow,
    });
    if (error || typeof data !== "number") throw new Error("Account rate limiter unavailable.");
    return data;
  }

  const header = process.env.SECURITY_TRUSTED_IP_HEADER;
  const ip = header ? request.headers.get(header)?.trim() : undefined;
  if (ip && isIP(ip)) {
    const retryAfter = await consume("network", ip, Math.max(limit * 4, 30), false);
    if (retryAfter) return retryAfter;
  }
  return consume("account", subject, limit, progressive);
}

export function securityResponse(body: object, status = 200, retryAfter = 0) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (retryAfter) headers.set("Retry-After", String(retryAfter));
  return NextResponse.json(body, { status, headers });
}

export const RECOVERY_COOKIE = "mk-password-recovery";

export async function startRecovery(supabase: SupabaseClient) {
  const { data } = await supabase.auth.getClaims();
  const sessionId = data?.claims.session_id;
  if (!sessionId) return false;
  const expires = Date.now() + 10 * 60_000;
  const value = `${expires}.${fingerprint("recovery", `${sessionId}:${expires}`)}`;
  (await cookies()).set(RECOVERY_COOKIE, value, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 600,
  });
  return true;
}

export async function hasRecoverySession(supabase: SupabaseClient) {
  const value = (await cookies()).get(RECOVERY_COOKIE)?.value;
  if (!value || !/^\d{13}\.[0-9a-f]{64}$/.test(value)) return false;
  const [expires, signature] = value.split(".");
  if (Number(expires) <= Date.now()) return false;
  const { data } = await supabase.auth.getClaims();
  const sessionId = data?.claims.session_id;
  if (!sessionId) return false;
  const digest = fingerprint("recovery", `${sessionId}:${expires}`);
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(digest, "hex"));
}

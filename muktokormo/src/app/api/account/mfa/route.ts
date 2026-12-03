import { getAccountAccess } from "@/lib/auth";
import { readSecurityInput } from "@/lib/security/request";
import { hasRecoverySession, recordAccountLogin, recordSecurityEvent, securityLimit, securityResponse } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const action = body?.action;
  if (!body || Object.keys(body).some((key) => !["action", "factorId", "code"].includes(key))
    || (action !== "enroll" && action !== "verify" && action !== "remove" && action !== "cancel")) {
    return securityResponse({ error: "Invalid authenticator request." }, 400);
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const access = user ? await getAccountAccess(supabase) : null;
  if (!user || !access || !["active", "mfa_required", "mfa_enrollment_required"].includes(access.status)) {
    return securityResponse({ error: "Sign in again to manage authenticators." }, 401);
  }

  try {
    const retryAfter = await securityLimit(request, "mfa", user.id, 12, 300);
    if (retryAfter) return securityResponse({ error: "Too many attempts. Try again later." }, 429, retryAfter);

    const { data: existing, error: listError } = await supabase.auth.mfa.listFactors();
    if (listError) return securityResponse({ error: "Could not load your authenticators." }, 503);

    if (action === "enroll") {
      if (access.status === "mfa_required" || await hasRecoverySession(supabase)) {
        return securityResponse({ error: "Verify your account before adding an authenticator." }, 403);
      }
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: "Muktokormo" });
      if (error) return securityResponse({ error: "Could not begin authenticator setup." }, 400);
      const qr = data.totp.qr_code.replace(/^data:image\/svg\+xml;utf-8,/, "");
      return securityResponse({ id: data.id, qr: `data:image/svg+xml;base64,${Buffer.from(qr).toString("base64")}`,
        secret: data.totp.secret });
    }

    const factor = existing.all.find((item) => item.id === body.factorId && item.factor_type === "totp");
    if (!factor) return securityResponse({ error: "Authenticator was not found." }, 404);

    if (action === "cancel") {
      if (factor.status !== "unverified") return securityResponse({ error: "Authenticator is already verified." }, 403);
      const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      return error ? securityResponse({ error: "Could not cancel setup." }, 400) : securityResponse({ ok: true });
    }

    if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      return securityResponse({ error: "Enter the six-digit code from your authenticator." }, 400);
    }
    if (factor.status !== "verified" && (access.status === "mfa_required" || await hasRecoverySession(supabase))) {
      return securityResponse({ error: "Use an existing verified authenticator." }, 403);
    }
    if (action === "remove" && (access.status !== "active" || factor.status !== "verified" || access.role === "admin")) {
      return securityResponse({ error: "This authenticator cannot be removed here." }, 403);
    }

    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: body.code });
    if (verifyError) return securityResponse({ error: "The authenticator code was invalid or expired." }, 400);

    if (action === "remove") {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (error) return securityResponse({ error: "Could not remove this authenticator." }, 400);
      await recordSecurityEvent("mfa_disabled", user.id);
    } else if (factor.status === "unverified") {
      await recordSecurityEvent("mfa_enabled", user.id);
    }
    if (access.status !== "active" && !(await hasRecoverySession(supabase))
      && (await getAccountAccess(supabase))?.status === "active") await recordAccountLogin(user.id);
    return securityResponse({ ok: true });
  } catch {
    return securityResponse({ error: "Authenticator management is temporarily unavailable." }, 503);
  }
}

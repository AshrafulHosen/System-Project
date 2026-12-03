import { cookies } from "next/headers";
import { readSecurityInput, validNewPassword } from "@/lib/security/request";
import { hasRecoverySession, RECOVERY_COOKIE, recordSecurityEvent, securityLimit, securityResponse } from "@/lib/security/server";
import { createClient, getAuthorizedUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const password = body?.password;
  if (!body || !validNewPassword(password) || Object.keys(body).some((key) => !["password", "currentPassword"].includes(key))) {
    return securityResponse({ error: "Use at least 12 characters and no more than 72 bytes for your new password." }, 400);
  }

  const supabase = await createClient();
  const { data: { user } } = await getAuthorizedUser(supabase);
  if (!user) return securityResponse({ error: "Sign in and complete any authenticator challenge first." }, 401);

  try {
    const recovery = await hasRecoverySession(supabase);
    const currentPassword = body.currentPassword;
    if (!recovery && (typeof currentPassword !== "string" || !currentPassword || currentPassword.length > 1024)) {
      return securityResponse({ error: "Enter your current password." }, 400);
    }
    const retryAfter = await securityLimit(request, "password", user.id, 6, 600);
    if (retryAfter) return securityResponse({ error: "Too many attempts. Try again later." }, 429, retryAfter);

    const { error } = await supabase.auth.updateUser({
      password,
      ...(!recovery && typeof currentPassword === "string" ? { current_password: currentPassword } : {}),
    });
    if (error) return securityResponse({ error: "Could not change the password. Check your credentials or request a fresh recovery link." }, 400);

    (await cookies()).delete(RECOVERY_COOKIE);
    await recordSecurityEvent(recovery ? "password_recovered" : "password_changed", user.id);
    const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
    return securityResponse({ ok: true, signedOut: !signOutError });
  } catch {
    return securityResponse({ error: "Password changes are temporarily unavailable." }, 503);
  }
}

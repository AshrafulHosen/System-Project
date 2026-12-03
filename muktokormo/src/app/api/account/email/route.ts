import { createClient as createAuthClient } from "@supabase/supabase-js";
import { publicOrigin, readSecurityInput } from "@/lib/security/request";
import { hasRecoverySession, securityLimit, securityResponse } from "@/lib/security/server";
import { createClient, getAuthorizedUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 254) {
    return securityResponse({ error: "Enter a valid email address." }, 400);
  }

  try {
    const supabase = await createClient();
    const emailRedirectTo = `${publicOrigin(request)}/auth/callback`;

    if (body?.action === "resend" && Object.keys(body).length === 2) {
      const retryAfter = await securityLimit(request, "confirm-email", email, 3, 900);
      if (!retryAfter) await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo } });
      return securityResponse({ ok: true });
    }

    if (body?.action !== "change" || Object.keys(body).length !== 3
      || typeof body.currentPassword !== "string" || !body.currentPassword || body.currentPassword.length > 1024) {
      return securityResponse({ error: "Enter your new email and current password." }, 400);
    }

    const { data: { user } } = await getAuthorizedUser(supabase);
    if (!user?.email || await hasRecoverySession(supabase)) {
      return securityResponse({ error: "Sign in and verify your account before changing your email." }, 401);
    }
    const retryAfter = await securityLimit(request, "change-email", user.id, 5, 900);
    if (retryAfter) return securityResponse({ error: "Too many attempts. Try again later." }, 429, retryAfter);

    const reauth = createAuthClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data, error } = await reauth.auth.signInWithPassword({ email: user.email, password: body.currentPassword });
    if (error || data.user?.id !== user.id) return securityResponse({ error: "Could not verify your current password." }, 400);
    const { error: cleanupError } = await reauth.auth.signOut({ scope: "local" });
    if (cleanupError) return securityResponse({ error: "Could not complete email re-authentication." }, 503);

    const { error: changeError } = await supabase.auth.updateUser({ email }, { emailRedirectTo });
    if (changeError) return securityResponse({ error: "Could not start the email change. Check the new address and try again." }, 400);
    return securityResponse({ ok: true });
  } catch {
    return securityResponse({ error: "Email security is temporarily unavailable." }, 503);
  }
}

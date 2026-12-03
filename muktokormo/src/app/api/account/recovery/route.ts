import { publicOrigin, readSecurityInput } from "@/lib/security/request";
import { securityLimit, securityResponse } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email.includes("@") || email.length > 254 || Object.keys(body ?? {}).length !== 1) {
    return securityResponse({ error: "Enter a valid email address." }, 400);
  }

  try {
    const retryAfter = await securityLimit(request, "recovery", email, 3, 900);
    if (!retryAfter) {
      const supabase = await createClient();
      await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${publicOrigin(request)}/auth/callback` });
    }
    return securityResponse({ ok: true });
  } catch {
    return securityResponse({ error: "Password recovery is temporarily unavailable." }, 503);
  }
}

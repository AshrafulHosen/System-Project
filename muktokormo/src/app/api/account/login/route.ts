import { getAccountAccess, dashboardPathForRole } from "@/lib/auth";
import { readSecurityInput, safeDestination } from "@/lib/security/request";
import { recordAccountLogin, recordSecurityEvent, securityLimit, securityResponse } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body?.password;
  if (!email || email.length > 254 || !email.includes("@") || typeof password !== "string"
    || !password || password.length > 1024 || Object.keys(body ?? {}).some((key) => !["email", "password", "next"].includes(key))) {
    return securityResponse({ error: "Could not sign in with those credentials." }, 400);
  }

  try {
    const retryAfter = await securityLimit(request, "login", email, 12, 900, true);
    if (retryAfter) {
      if (!(await securityLimit(request, "restriction-event", email, 1, 900))) {
        await recordSecurityEvent("login_restricted");
      }
      return securityResponse({ error: "Too many attempts. Try again later." }, 429, retryAfter);
    }

    const supabase = await createClient(request.headers.get("user-agent"));
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      await recordSecurityEvent("login_failed");
      return securityResponse({ error: "Could not sign in with those credentials." }, 401);
    }

    const access = await getAccountAccess(supabase);
    if (!access || access.status === "inactive") {
      await supabase.auth.signOut({ scope: "local" });
      return securityResponse({ error: "Could not verify your session. Try again." }, 503);
    }

    if (access.status === "active") await recordAccountLogin(data.user.id);
    const next = safeDestination(typeof body?.next === "string" ? body.next : null);
    const destination = access.status !== "active" ? "/dashboard/settings/security"
      : next ?? (access.role ? dashboardPathForRole(access.role) : "/dashboard");
    return securityResponse({ destination, role: access.role });
  } catch {
    return securityResponse({ error: "Sign-in is temporarily unavailable." }, 503);
  }
}

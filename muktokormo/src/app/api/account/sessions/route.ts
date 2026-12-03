import { readSecurityInput } from "@/lib/security/request";
import { recordSecurityEvent, securityResponse } from "@/lib/security/server";
import { createClient, getAuthorizedUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const body = await readSecurityInput(request);
  const supabase = await createClient();
  const { data: { user } } = await getAuthorizedUser(supabase);
  if (!user) return securityResponse({ error: "Sign in and complete any authenticator challenge first." }, 401);

  if (body && Object.keys(body).length === 1 && typeof body.sessionId === "string"
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.sessionId)) {
    const { data, error } = await supabase.rpc("revoke_account_session", { p_session_id: body.sessionId });
    if (error) return securityResponse({ error: "Could not sign out that session." }, 503);
    return data ? securityResponse({ ok: true }) : securityResponse({ error: "Session was not found." }, 404);
  }
  if (!body || Object.keys(body).length !== 1 || (body.scope !== "global" && body.scope !== "others")) {
    return securityResponse({ error: "Invalid session request." }, 400);
  }

  const { error } = await supabase.auth.signOut({ scope: body.scope });
  if (error) return securityResponse({ error: "Could not sign out the selected sessions." }, 503);
  await recordSecurityEvent("sessions_revoked", user.id);
  return securityResponse({ ok: true });
}

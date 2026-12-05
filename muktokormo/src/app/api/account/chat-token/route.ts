import { getAccountAccess } from "@/lib/auth";
import { buildStableTalkUserId } from "@/lib/talkjs";
import { securityResponse } from "@/lib/security/server";
import { allowsApiMutation } from "@/lib/security/request";
import { createClient } from "@/lib/supabase/server";
import { getTalkJsConfig, saveTalkJsResource, signTalkJsUserToken } from "@/lib/talkjs-server";

export async function POST(request: Request) {
  if (!allowsApiMutation(request)) return securityResponse({ error: "Request origin is not allowed." }, 403);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const access = user ? await getAccountAccess(supabase) : null;
  if (!user || access?.status !== "active" || !access.role) {
    return securityResponse({ error: "Sign in with a verified account to open chat." }, 401);
  }

  const config = getTalkJsConfig();
  if (!config) {
    return securityResponse({ error: "Chat setup is incomplete. Contact support if this continues." }, 503);
  }

  const talkUserId = buildStableTalkUserId({ userId: user.id, role: access.role });
  try {
    const name = typeof user.user_metadata.full_name === "string" ? user.user_metadata.full_name : "Muktokormo user";
    await saveTalkJsResource(config, "users", talkUserId, {
      name, role: access.role, ...(user.email ? { email: [user.email] } : {}),
    });
  } catch (error) {
    console.error("TalkJS account provisioning failed", error);
    return securityResponse({ error: "The chat provider could not start your session. Try again." }, 502);
  }
  return securityResponse({
    token: signTalkJsUserToken(config, talkUserId),
    userId: talkUserId,
    appId: config.appId,
  });
}

import { createHmac } from "node:crypto";
import { getAccountAccess } from "@/lib/auth";
import { buildStableTalkUserId, TALKJS_APP_ID } from "@/lib/talkjs";
import { securityResponse } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const access = user ? await getAccountAccess(supabase) : null;
  if (!user || access?.status !== "active" || !access.role) {
    return securityResponse({ error: "A verified session is required for chat." }, 401);
  }

  const secret = process.env.TALKJS_SECRET_KEY;
  if (!secret) {
    return process.env.NODE_ENV === "development"
      ? securityResponse({ token: null })
      : securityResponse({ error: "Chat authentication is temporarily unavailable." }, 503);
  }

  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const payload = encode({ tokenType: "user", iss: TALKJS_APP_ID,
    sub: buildStableTalkUserId({ userId: user.id, role: access.role }), iat, exp: iat + 300 });
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${payload}`;
  return securityResponse({ token: `${unsigned}.${createHmac("sha256", secret).update(unsigned).digest("base64url")}` });
}

import { createHmac } from "node:crypto";

interface TalkJsConfig {
  appId: string;
  secret: string;
}

export function getTalkJsConfig(env: NodeJS.ProcessEnv = process.env): TalkJsConfig | null {
  const appId = env.NEXT_PUBLIC_TALKJS_APP_ID?.trim();
  const secret = env.TALKJS_SECRET_KEY?.trim();
  return appId && secret && env.TALKJS_BROWSER_SYNC_DISABLED === "true" ? { appId, secret } : null;
}

function signToken(config: TalkJsConfig, claims: { tokenType: "admin" } | { tokenType: "user"; sub: string }, lifetime: number) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload = encode({ ...claims, iss: config.appId, iat: issuedAt, exp: issuedAt + lifetime });
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${payload}`;
  return `${unsigned}.${createHmac("sha256", config.secret).update(unsigned).digest("base64url")}`;
}

export function signTalkJsUserToken(config: TalkJsConfig, userId: string) {
  return signToken(config, { tokenType: "user", sub: userId }, 300);
}

export async function saveTalkJsResource(config: TalkJsConfig, resource: "users" | "conversations", id: string, body: object) {
  const token = signToken(config, { tokenType: "admin" }, 30);
  const response = await fetch(`https://api.talkjs.com/v1/${encodeURIComponent(config.appId)}/${resource}/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`TalkJS ${resource} update returned ${response.status}`);
}

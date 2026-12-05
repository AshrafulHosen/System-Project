const GATEWAY_CALLBACKS = new Set([
  "/api/payments/cancel",
  "/api/payments/fail",
  "/api/payments/ipn",
  "/api/payments/success",
]);

export function publicOrigin(request: Request, configuredUrl = process.env.APP_URL): string {
  const incoming = new URL(request.url);
  const configured = configuredUrl ? new URL(configuredUrl) : null;
  if (process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1", "[::1]"].includes(incoming.hostname)) {
    const host = request.headers.get("host");
    // Only honor a forwarded host when it names the configured public origin.
    if (configured && [host, request.headers.get("x-forwarded-host")].includes(configured.host)) {
      return configured.origin;
    }
    // Next can normalize the request URL to localhost while the browser uses a loopback IP.
    if (host && /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)) {
      return new URL(`${incoming.protocol}//${host}`).origin;
    }
    return incoming.origin;
  }
  return configured?.origin ?? incoming.origin;
}

export function allowsApiMutation(request: Request, configuredUrl = process.env.APP_URL): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
  if (GATEWAY_CALLBACKS.has(new URL(request.url).pathname)) return true;

  const origin = request.headers.get("origin");
  if (origin !== null) {
    try {
      if (configuredUrl && origin === new URL(configuredUrl).origin) return true;
      return origin === publicOrigin(request, configuredUrl);
    } catch {
      return false;
    }
  }

  // Non-browser clients may use cookie jars. Browsers report how the request
  // was initiated even when Origin is absent.
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

export function safeDestination(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) {
    return null;
  }
  return value;
}

export const MIN_PASSWORD_LENGTH = 12;

export function validNewPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= MIN_PASSWORD_LENGTH && new TextEncoder().encode(value).length <= 72;
}

export async function readSecurityInput(request: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const raw = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
    const data: unknown = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

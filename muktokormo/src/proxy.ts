import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { allowsApiMutation } from "@/lib/security/request";

export async function proxy(request: NextRequest) {
  if (!allowsApiMutation(request)) {
    return NextResponse.json({ ok: false, error: "Request origin is not allowed." }, {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookieOptions: { secure: process.env.NODE_ENV === "production", sameSite: "lax" },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(tokens, headers) {
        tokens.forEach(({ name, value }) => request.cookies.set(name, value));
        const next = NextResponse.next({ request });
        response.cookies.getAll().forEach((cookie) => next.cookies.set(cookie));
        tokens.forEach(({ name, value, options }) => next.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([key, value]) => next.headers.set(key, value));
        response = next;
      },
    },
  });
  await supabase.auth.getClaims();
  return response;
}

export const config = { matcher: ["/api/:path*", "/dashboard/:path*", "/admin/:path*"] };

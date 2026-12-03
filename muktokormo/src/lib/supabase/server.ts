import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getAccountAccess } from "@/lib/auth";

export async function getAuthorizedUser(supabase: SupabaseClient) {
  const result = await supabase.auth.getUser();
  if (result.error || !result.data.user) return result;

  const access = await getAccountAccess(supabase);
  if (access?.status !== "active") {
    return { data: { user: null }, error: new Error("An active, verified session is required.") };
  }

  return result;
}

export async function createClient(userAgent?: string | null) {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      ...(userAgent ? { global: { headers: { "User-Agent": userAgent.slice(0, 320) } } } : {}),
      cookieOptions: { secure: process.env.NODE_ENV === "production", sameSite: "lax" },
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            return;
          }
        },
      },
    }
  );
}

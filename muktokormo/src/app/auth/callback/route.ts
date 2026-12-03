import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/security/request";
import { startRecovery } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const origin = publicOrigin(request);
  const redirect = (path: string) => NextResponse.redirect(new URL(path, origin), {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  const params = new URL(request.url).searchParams;
  const supabase = await createClient();
  const tokenHash = params.get("token_hash");
  if (params.get("type") === "recovery" && tokenHash && /^[A-Za-z0-9_-]{20,256}$/.test(tokenHash)) {
    const { data, error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
    if (error || !data.session) return redirect("/login?link=invalid");
    try {
      if (await startRecovery(supabase)) return redirect("/dashboard/settings/security");
    } catch {
      // A recovery session without the short-lived application proof is unusable here.
    }
    await supabase.auth.signOut({ scope: "local" });
    return redirect("/login?link=invalid");
  }

  const code = params.get("code");
  if (!code) return redirect("/login?link=invalid");
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  return redirect(!error && data.session ? "/dashboard" : "/login?link=invalid");
}

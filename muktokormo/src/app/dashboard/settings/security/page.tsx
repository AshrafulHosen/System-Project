import Link from "next/link";
import { redirect } from "next/navigation";
import { getAccountAccess } from "@/lib/auth";
import { hasRecoverySession } from "@/lib/security/server";
import { createClient } from "@/lib/supabase/server";
import SecuritySettings from "./security-settings";

export default async function SecurityPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const access = await getAccountAccess(supabase);
  if (access?.status === "inactive") redirect("/login");

  const recovery = await hasRecoverySession(supabase);
  const [{ data: factorData }, { data: phone }, { data: sessions }, { data: events }] = await Promise.all([
    supabase.auth.mfa.listFactors(),
    supabase.from("users").select("phone_verified").eq("id", user.id).maybeSingle(),
    supabase.rpc("list_account_sessions"),
    supabase.from("security_events").select("id, kind, created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
  ]);
  const factors = factorData?.all.filter((factor) => factor.factor_type === "totp")
    .map(({ id, status, friendly_name }) => ({ id, status, name: friendly_name ?? "Authenticator app" })) ?? [];

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:px-8">
      <Link href="/dashboard" className="text-sm font-semibold text-navy">Dashboard</Link>
      <h1 className="mt-3 text-3xl font-bold text-ink">Account security</h1>
      {access?.role === "admin" && access.status === "active" && (
        <Link href="/admin/security" className="mt-3 inline-block text-sm font-semibold text-navy">Admin security activity</Link>
      )}
      {access && access.status !== "role_conflict" && access.status !== "email_unverified" ? (
        <SecuritySettings
          role={access.role} status={access.status} recovery={recovery} factors={factors}
          emailVerified={Boolean(user.email_confirmed_at)} phoneVerified={Boolean(phone?.phone_verified)}
          sessions={sessions ?? []} events={events ?? []}
        />
      ) : (
        <p className="mt-6 rounded-xl border border-line bg-white p-5 text-ink">
          {access?.status === "role_conflict" ? "Your account has conflicting marketplace roles. Contact support to verify your account."
            : access?.status === "email_unverified" ? "Confirm your email address to access your workspace."
              : "Security settings are temporarily unavailable."}
        </p>
      )}
    </main>
  );
}

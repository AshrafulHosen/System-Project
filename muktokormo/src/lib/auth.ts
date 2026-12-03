import type { SupabaseClient } from "@supabase/supabase-js";

export type UserRole = "client" | "freelancer" | "admin";

type AccountAccess = {
  role: UserRole | null;
  status: "active" | "inactive" | "email_unverified" | "mfa_required" | "mfa_enrollment_required" | "role_conflict";
};

const ROLE_PATHS: Record<UserRole, string> = {
  client: "/dashboard/client",
  freelancer: "/dashboard/freelancer",
  admin: "/dashboard/admin",
};

export function dashboardPathForRole(role: UserRole): string {
  return ROLE_PATHS[role] || "/dashboard";
}

export async function getAccountAccess(supabase: SupabaseClient): Promise<AccountAccess | null> {
  const { data, error } = await supabase.rpc("account_access");
  return error ? null : data as AccountAccess | null;
}

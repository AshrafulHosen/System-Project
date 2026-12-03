import { redirect } from "next/navigation";
import { dashboardPathForRole, getAccountAccess, type UserRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function requireDashboardRole(role?: UserRole) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const access = await getAccountAccess(supabase);
  if (!access || access.status === "inactive") redirect("/login");
  if (access.status !== "active" || !access.role) redirect("/dashboard/settings/security");
  if (role && access.role !== role) redirect(dashboardPathForRole(access.role));

  return { supabase, role: access.role };
}

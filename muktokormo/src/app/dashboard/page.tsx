import { redirect } from "next/navigation";
import { dashboardPathForRole } from "@/lib/auth";
import { requireDashboardRole } from "@/lib/security/dashboard";

export default async function DashboardPage() {
  const { role } = await requireDashboardRole();
  redirect(dashboardPathForRole(role));
}

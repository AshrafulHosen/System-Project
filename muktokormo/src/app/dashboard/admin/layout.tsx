import type { ReactNode } from "react";
import { requireDashboardRole } from "@/lib/security/dashboard";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireDashboardRole("admin");
  return children;
}

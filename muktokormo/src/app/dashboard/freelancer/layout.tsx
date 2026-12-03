import type { ReactNode } from "react";
import { requireDashboardRole } from "@/lib/security/dashboard";

export default async function FreelancerDashboardLayout({ children }: { children: ReactNode }) {
  await requireDashboardRole("freelancer");
  return children;
}

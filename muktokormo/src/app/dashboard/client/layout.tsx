import type { ReactNode } from "react";
import { requireDashboardRole } from "@/lib/security/dashboard";

export default async function ClientDashboardLayout({ children }: { children: ReactNode }) {
  await requireDashboardRole("client");
  return children;
}

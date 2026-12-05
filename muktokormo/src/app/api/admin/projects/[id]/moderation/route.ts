import { marketplaceError, marketplaceMutation } from "@/lib/marketplace/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { securityResponse } from "@/lib/security/server";
import { isUuid } from "@/lib/payments/constants";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return securityResponse({ error: "Project not found." }, 404);
  const context = await marketplaceMutation(request);
  if (context.response) return context.response;
  const { action, reason } = context.input;
  if ((action !== "archive" && action !== "restore") || typeof reason !== "string" || reason.trim().length < 12 || reason.length > 1000) {
    return securityResponse({ error: "Choose an action and enter a reason containing 12 to 1,000 characters." }, 400);
  }
  const { data, error } = await createAdminClient().rpc("marketplace_moderate_project", {
    p_admin: context.userId, p_project: id, p_action: action, p_reason: reason,
  });
  return error ? marketplaceError(error) : securityResponse({ status: data });
}

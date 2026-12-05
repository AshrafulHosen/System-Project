import { marketplaceError, marketplaceMutation } from "@/lib/marketplace/server";
import { isUuid } from "@/lib/payments/constants";
import { securityResponse } from "@/lib/security/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return securityResponse({ error: "Contract not found." }, 404);
  const context = await marketplaceMutation(request);
  if (context.response) return context.response;
  const { action, version, changeId, scope, deadline } = context.input;
  if (typeof action !== "string" || !["request", "accept", "reject", "withdraw"].includes(action)
    || typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > 2147483647
    || (action === "request" && (typeof scope !== "string" || scope.length > 12000
      || (deadline !== null && (typeof deadline !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)))))
    || (action !== "request" && !isUuid(changeId))) {
    return securityResponse({ error: "Check the agreement version and change details." }, 400);
  }
  const { data, error } = await createAdminClient().rpc("marketplace_agreement_change", {
    p_user: context.userId, p_contract: id, p_action: action, p_version: version,
    p_change: action === "request" ? null : changeId, p_scope: action === "request" ? scope : null,
    p_deadline: action === "request" ? deadline : null,
  });
  if (error?.code === "23505") return securityResponse({ error: "Resolve the existing change request first." }, 409);
  if (error?.code === "22008") return securityResponse({ error: "Enter a valid expected completion date." }, 400);
  return error ? marketplaceError(error) : securityResponse({ id: data });
}

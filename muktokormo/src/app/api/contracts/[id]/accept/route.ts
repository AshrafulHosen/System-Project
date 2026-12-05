import { marketplaceError, marketplaceMutation } from "@/lib/marketplace/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { securityResponse } from "@/lib/security/server";
import { isUuid } from "@/lib/payments/constants";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return securityResponse({ error: "Contract not found." }, 404);
  const context = await marketplaceMutation(request);
  if (context.response) return context.response;
  const { version } = context.input;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > 2147483647) {
    return securityResponse({ error: "Reload the contract to review the current terms." }, 400);
  }
  const { error } = await createAdminClient().rpc("marketplace_confirm_contract", {
    p_user: context.userId, p_contract: id, p_version: version,
  });
  return error ? marketplaceError(error) : securityResponse({ ok: true });
}

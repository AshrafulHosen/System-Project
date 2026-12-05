import { marketplaceError, marketplaceMutation, writeProposal } from "@/lib/marketplace/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { securityResponse } from "@/lib/security/server";
import { isUuid } from "@/lib/payments/constants";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return securityResponse({ error: "Proposal not found." }, 404);
  const context = await marketplaceMutation(request);
  if (context.response) return context.response;
  const { input, userId } = context;
  if (input.action === "edit") return writeProposal(userId, input, id);
  if (typeof input.action !== "string" || !["accept", "reject", "shortlist", "unshortlist", "withdraw"].includes(input.action)) {
    return securityResponse({ error: "Choose a valid proposal action." }, 400);
  }
  const { data, error } = await createAdminClient().rpc("marketplace_proposal_action", {
    p_user: userId, p_proposal: id, p_action: input.action,
  });
  return error ? marketplaceError(error) : securityResponse(data);
}

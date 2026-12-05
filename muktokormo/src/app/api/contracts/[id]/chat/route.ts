import { getSessionUserId } from "@/lib/milestones/server";
import { isUuid } from "@/lib/payments/constants";
import { loadAuthorizedContractForUser } from "@/lib/payments/contracts-server";
import { allowsApiMutation } from "@/lib/security/request";
import { securityResponse } from "@/lib/security/server";
import { buildStableTalkUserId } from "@/lib/talkjs";
import { getTalkJsConfig, saveTalkJsResource } from "@/lib/talkjs-server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!allowsApiMutation(request)) return securityResponse({ error: "Request origin is not allowed." }, 403);
  const { id } = await params;
  if (!isUuid(id)) return securityResponse({ error: "Contract not found." }, 404);
  const userId = await getSessionUserId();
  if (!userId) return securityResponse({ error: "Sign in to open contract messages." }, 401);
  const context = await loadAuthorizedContractForUser(id, userId);
  if (!context.ok || !context.contractRow || (!context.isContractClient && !context.isContractFreelancer)) {
    return securityResponse({ error: "You are not a participant in this contract." }, 403);
  }
  if (!context.clientUserId || !context.freelancerUserId) {
    return securityResponse({ error: "Contract participants could not be loaded." }, 409);
  }
  const config = getTalkJsConfig();
  if (!config) return securityResponse({ error: "Chat setup is incomplete. Contact support if this continues." }, 503);
  const conversationId = `mk_contract_${id.toLowerCase()}`;
  const client = buildStableTalkUserId({ userId: context.clientUserId, role: "client" });
  const freelancer = buildStableTalkUserId({ userId: context.freelancerUserId, role: "freelancer" });
  try {
    const db = createAdminClient();
    const [clientProfile, freelancerProfile] = await Promise.all([
      db.from("clients").select("display_name, avatar_url").eq("user_id", context.clientUserId).single(),
      db.from("freelancers").select("display_name, avatar_url").eq("user_id", context.freelancerUserId).single(),
    ]);
    if (clientProfile.error || freelancerProfile.error) {
      return securityResponse({ error: "Contract participants could not be loaded." }, 409);
    }
    await Promise.all([
      saveTalkJsResource(config, "users", client, {
        name: clientProfile.data.display_name || "Client", role: "client", photoUrl: clientProfile.data.avatar_url,
      }),
      saveTalkJsResource(config, "users", freelancer, {
        name: freelancerProfile.data.display_name || "Freelancer", role: "freelancer", photoUrl: freelancerProfile.data.avatar_url,
      }),
    ]);
    await saveTalkJsResource(config, "conversations", conversationId, {
      subject: context.contractRow.agreement_terms?.title ?? context.projectTitle,
      participants: { [client]: { access: "ReadWrite" }, [freelancer]: { access: "ReadWrite" } },
    });
    return securityResponse({ conversationId });
  } catch (error) {
    console.error("Contract conversation could not be provisioned", error);
    return securityResponse({ error: "Contract chat could not be opened. Try again." }, 502);
  }
}

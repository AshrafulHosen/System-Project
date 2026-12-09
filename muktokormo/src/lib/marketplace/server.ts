import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionUserId } from "@/lib/milestones/server";
import { securityResponse } from "@/lib/security/server";
import { allowsApiMutation, readSecurityInput } from "@/lib/security/request";
import { isUuid } from "@/lib/payments/constants";
import { isMissingDatabaseFeature } from "@/lib/data/postgrest";

export async function marketplaceMutation(request: Request) {
  if (!allowsApiMutation(request)) return { response: securityResponse({ error: "Request origin is not allowed." }, 403) } as const;
  const userId = await getSessionUserId();
  if (!userId) return { response: securityResponse({ error: "Sign in to continue." }, 401) } as const;
  const input = await readSecurityInput(request, 40_000);
  if (!input) return { response: securityResponse({ error: "Enter valid request details." }, 400) } as const;
  return { userId, input } as const;
}

export function marketplaceError(error: { code: string; message: string }) {
  if (isMissingDatabaseFeature(error)) {
    return securityResponse({ error: "This action is temporarily unavailable while the marketplace database is being updated." }, 503);
  }
  const status = { P0002: 404, "42501": 403, "23505": 409, "23514": 409 }[error.code];
  if (error.code === "23505") return securityResponse({ error: "An application or contract already exists for this project." }, 409);
  if (status) return securityResponse({ error: error.message }, status);
  console.error("Marketplace mutation failed", error.code, error.message);
  return securityResponse({ error: "We could not save the change. Try again." }, 500);
}

const textList = (value: unknown, limit: number): value is string[] =>
  Array.isArray(value) && value.length <= limit && value.every((item) => typeof item === "string");

export async function writeProposal(userId: string, input: Record<string, unknown>, proposalId: string | null) {
  const { jobId, bidAmountBdt, deliveryDays, coverLetter, biddingType } = input;
  const { milestones = [], portfolioLinks = [], relevantSkills = [], screeningAnswers = [] } = input;
  if (!isUuid(jobId) || typeof bidAmountBdt !== "number" || !Number.isFinite(bidAmountBdt)
    || typeof deliveryDays !== "number" || !Number.isInteger(deliveryDays) || typeof coverLetter !== "string"
    || (biddingType !== "PROJECT" && biddingType !== "MILESTONES")
    || !textList(portfolioLinks, 5) || !textList(relevantSkills, 12) || !textList(screeningAnswers, 5)
    || !Array.isArray(milestones) || milestones.length > 20
    || milestones.some((item) => !item || typeof item.title !== "string"
      || typeof item.amountBdt !== "number" || !Number.isFinite(item.amountBdt)
      || typeof item.deliveryDays !== "number" || !Number.isInteger(item.deliveryDays))) {
    return securityResponse({ error: "Check your bid, delivery estimate, and proposal details." }, 400);
  }
  const admin = createAdminClient();
  const { data: freelancer } = await admin
    .from("freelancers")
    .select("is_nid_verified")
    .eq("user_id", userId)
    .maybeSingle();
  if (!freelancer?.is_nid_verified) {
    return securityResponse({ error: "Please verify your account (NID verification) before placing a bid." }, 403);
  }
  const { data, error } = await admin.rpc("marketplace_write_proposal", {
    p_user: userId, p_project: jobId, p_proposal: proposalId, p_bid: bidAmountBdt, p_delivery: deliveryDays,
    p_cover: coverLetter, p_mode: biddingType, p_milestones: milestones, p_links: portfolioLinks,
    p_skills: relevantSkills, p_answers: screeningAnswers,
  });
  return error ? marketplaceError(error) : securityResponse({ id: data }, proposalId ? 200 : 201);
}

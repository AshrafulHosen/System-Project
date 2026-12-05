import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobBid, BidMilestone, TrackedProposal } from "@/types";
import { readAllRows } from "./postgrest";
import {
  mapProposalRow,
  mapProposalToTracked,
  firstEmbed,
  DEFAULT_AVATAR,
  type ProposalRow,
} from "@/lib/data/mappers";

const PROPOSAL_SELECT =
  "*, freelancers(display_name, title, avatar_url, rating, reviews_count, is_nid_verified), proposal_milestones(id, sort_order, title, amount_bdt, delivery_days)";

export async function fetchProposalsForJob(
  supabase: SupabaseClient,
  jobId: string
): Promise<JobBid[]> {
  const rows = await readAllRows((start, end) => supabase
    .from("proposals")
    .select(PROPOSAL_SELECT)
    .eq("project_id", jobId)
    .order("created_at", { ascending: false }).order("id").range(start, end));
  return (rows as ProposalRow[]).map(mapProposalRow);
}

export async function fetchMyJobBids(
  supabase: SupabaseClient,
  freelancerId: string
): Promise<JobBid[]> {
  const rows = await readAllRows((start, end) => supabase
    .from("proposals")
    .select(PROPOSAL_SELECT)
    .eq("freelancer_id", freelancerId)
    .neq("status", "withdrawn")
    .order("created_at", { ascending: false }).order("id").range(start, end));
  return (rows as ProposalRow[]).map(mapProposalRow);
}

export async function fetchMyProposals(
  supabase: SupabaseClient,
  freelancerId: string
): Promise<TrackedProposal[]> {
  const rows = await readAllRows((start, end) => supabase
    .from("proposals")
    .select(
      "*, projects(id, title, title_bn, created_at, clients(display_name, company_name))"
    )
    .eq("freelancer_id", freelancerId)
    .order("created_at", { ascending: false }).order("id").range(start, end));
  return (rows as ProposalRow[]).map(mapProposalToTracked);
}

export interface ClientProposal {
  id: string;
  jobTitle: string;
  jobTitleBn: string;
  freelancerName: string;
  freelancerAvatar: string;
  freelancerTitle: string;
  rating: number;
  reviews: number;
  bidBdt: number;
  deliveryDays: number;
  coverNote: string;
  isShortlisted: boolean;
  status?: "PENDING" | "SHORTLISTED" | "ACCEPTED" | "REJECTED" | string;
  freelancerId?: string;
  projectId?: string;
  freelancerNameBn?: string;
  freelancerTitleBn?: string;
  coverNoteBn?: string;
}

export async function fetchClientProposals(
  supabase: SupabaseClient,
  clientId: string
): Promise<ClientProposal[]> {
  const rows = await readAllRows((start, end) => supabase
    .from("proposals")
    .select(
      "*, projects!inner(id, title, title_bn, client_id), freelancers(id, display_name, title, avatar_url, rating, reviews_count)"
    )
    .eq("projects.client_id", clientId)
    .neq("status", "withdrawn")
    .order("created_at", { ascending: false }).order("id").range(start, end));
  return (rows as ProposalRow[]).map((row) => {
    const freelancer = firstEmbed(row.freelancers);
    const project = firstEmbed(row.projects);
    const status = (row.status ?? "pending").toLowerCase();
    return {
      id: row.id,
      jobTitle: project?.title || "Job Post",
      jobTitleBn: project?.title_bn || project?.title || "Job Post",
      freelancerName: freelancer?.display_name || "Freelancer",
      freelancerAvatar: freelancer?.avatar_url || DEFAULT_AVATAR,
      freelancerTitle: freelancer?.title || "Freelancer",
      rating: Number(freelancer?.rating ?? 0),
      reviews: freelancer?.reviews_count ?? 0,
      bidBdt: row.bid_amount,
      deliveryDays: row.delivery_days ?? 0,
      coverNote: row.cover_letter,
      isShortlisted: status === "shortlisted",
      status: (row.status ?? "pending").toUpperCase(),
      freelancerId: row.freelancer_id,
      projectId: row.project_id,
    };
  });
}

export interface SubmitProposalInput {
  jobId: string;
  freelancerId: string;
  bidAmountBdt: number;
  platformFeeBdt: number;
  netEarnedBdt: number;
  deliveryDays: number;
  biddingType: "PROJECT" | "MILESTONES";
  milestones?: BidMilestone[];
  coverLetter: string;
  portfolioLinks?: string[];
  relevantSkills?: string[];
  screeningAnswers?: string[];
  payoutMethod: "BKASH" | "NAGAD" | "ROCKET" | "BANK";
  payoutAccount: string;
}

export async function submitProposal(
  supabase: SupabaseClient,
  input: SubmitProposalInput,
  proposalId?: string,
): Promise<{ proposal?: JobBid; error?: string }> {
  const result = await proposalRequest(proposalId ? `/api/proposals/${proposalId}` : "/api/proposals",
    proposalId ? "PATCH" : "POST", {
      jobId: input.jobId, coverLetter: input.coverLetter, bidAmountBdt: input.bidAmountBdt,
      deliveryDays: input.deliveryDays, biddingType: input.biddingType,
      milestones: input.milestones, portfolioLinks: input.portfolioLinks, relevantSkills: input.relevantSkills,
      screeningAnswers: input.screeningAnswers, action: proposalId ? "edit" : undefined,
    });
  if (!result.id) return { error: result.error ?? "Unable to save your proposal." };
  const { data } = await supabase.from("proposals").select(PROPOSAL_SELECT).eq("id", result.id).maybeSingle();
  return data ? { proposal: mapProposalRow(data as ProposalRow) } : {};
}

async function proposalRequest(url: string, method: string, input: object): Promise<{
  id?: string; status?: string; contractId?: string; error?: string;
}> {
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return await response.json();
  } catch {
    return { error: "The request failed. Try again." };
  }
}

export function acceptProposal(proposalId: string) {
  return proposalRequest(`/api/proposals/${proposalId}`, "PATCH", { action: "accept" });
}

export async function updateProposalStatus(
  proposalId: string,
  status: "PENDING" | "SHORTLISTED" | "REJECTED",
): Promise<boolean> {
  const action = { PENDING: "unshortlist", SHORTLISTED: "shortlist", REJECTED: "reject" }[status];
  const result = await proposalRequest(`/api/proposals/${proposalId}`, "PATCH", { action });
  return Boolean(result.status);
}

export async function withdrawProposal(proposalId: string): Promise<boolean> {
  const result = await proposalRequest(`/api/proposals/${proposalId}`, "PATCH", { action: "withdraw" });
  return result.status === "withdrawn";
}

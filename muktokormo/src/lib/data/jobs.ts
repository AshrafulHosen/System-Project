import type { SupabaseClient } from "@supabase/supabase-js";
import type { Job, DraftJob } from "@/types";
import { isMissingDatabaseFeature, readAllRows, textSearchFilter } from "./postgrest";
import { isUuid } from "@/lib/payments/constants";
import {
  mapJobRow,
  mapProjectToDraft,
  type ProjectRow,
} from "@/lib/data/mappers";

const JOB_SELECT =
  "*, clients(display_name, company_name, location, rating, reviews_count, is_verified)";
const JOB_PAGE_SIZE = 12;

function openPublicProjects(supabase: SupabaseClient, countOnly: boolean, includeVisibility: boolean) {
  const projects = supabase.from("projects");
  const query = (countOnly ? projects.select("id", { count: "exact" }).limit(1) : projects.select(JOB_SELECT))
    .eq("status", "open");
  return includeVisibility
    ? query.eq("visibility", "public").or(`application_deadline.is.null,application_deadline.gte.${dhakaDate()}`)
    : query;
}

export async function fetchJobById(
  supabase: SupabaseClient,
  jobId: string
): Promise<Job | null> {
  if (!isUuid(jobId)) return null;
  const { data, error } = await supabase
    .from("projects")
    .select(JOB_SELECT)
    .eq("id", jobId)
    .maybeSingle();

  if (error) throw error;
  return data ? mapJobRow(data as ProjectRow) : null;
}

export async function fetchOpenJobs(
  supabase: SupabaseClient,
  limit = 24,
): Promise<Job[]> {
  const fetch = (includeVisibility: boolean) => openPublicProjects(supabase, false, includeVisibility)
    .order("created_at", { ascending: false }).order("id").limit(limit);
  let { data, error } = await fetch(true);
  if (isMissingDatabaseFeature(error)) ({ data, error } = await fetch(false));

  if (error) {
    console.error("fetchOpenJobs failed:", error.message);
    return [];
  }

  return ((data ?? []) as unknown as ProjectRow[]).map(mapJobRow);
}

export function dhakaDate() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Dhaka" }).format(new Date());
}

export async function countOpenJobs(supabase: SupabaseClient) {
  let { count, error } = await openPublicProjects(supabase, true, true);
  if (isMissingDatabaseFeature(error)) ({ count, error } = await openPublicProjects(supabase, true, false));
  if (error) console.error("countOpenJobs failed:", error.message);
  return count ?? 0;
}

type JobSearch = {
  query: string; category: string | null; skill: string; budget: string;
  experience: string; jobType: string; status: string; sort: string;
  saved: boolean; page: number; freelancerId: string | null;
  signal?: AbortSignal;
};

const closedStatuses = "completed,closed,expired,paused,in_progress,cancelled";

async function searchProjectsWithFilters(supabase: SupabaseClient, options: JobSearch, min: number | null, max: number | null, includeVisibility: boolean) {
  const start = options.page * JOB_PAGE_SIZE;
  let query = supabase.from("projects").select(JOB_SELECT);
  if (includeVisibility) query = query.eq("visibility", "public");
  if (options.status === "closed") {
    query = includeVisibility
      ? query.or(`status.in.(${closedStatuses}),and(status.eq.open,application_deadline.lt.${dhakaDate()})`)
      : query.in("status", closedStatuses.split(","));
  } else if (options.status === "all") {
    query = query.in("status", ["open", ...closedStatuses.split(",")]);
  } else {
    query = query.eq("status", "open");
    if (includeVisibility) query = query.or(`application_deadline.is.null,application_deadline.gte.${dhakaDate()}`);
  }
  if (options.category) query = query.eq("category", options.category);
  if (options.experience !== "ALL") query = query.eq("experience_level", options.experience);
  if (options.jobType !== "ALL") query = query.eq("job_type", options.jobType);
  if (min !== null) query = query.or(`budget_max.gte.${min},and(budget_max.is.null,budget_bdt.gte.${min})`);
  if (max !== null) query = query.or(`budget_min.lte.${max},and(budget_min.is.null,budget_bdt.lte.${max})`);
  const skill = options.skill.trim().slice(0, 70);
  if (skill) query = query.contains("skills_required", [skill]);
  const phrase = options.query.trim().slice(0, 120);
  if (phrase) query = query.or(textSearchFilter(phrase, ["title", "title_bn", "description", "description_bn"], "skills_required"));
  if (options.sort === "BUDGET_HIGH") query = query.order("budget_max", { ascending: false, nullsFirst: false });
  if (options.sort === "BUDGET_LOW") query = query.order("budget_min", { ascending: true, nullsFirst: false });
  if (options.sort === "FEWEST_BIDS") query = query.order("proposals_count");
  query = query.order("created_at", { ascending: false }).order("id").range(start, start + JOB_PAGE_SIZE);
  return options.signal ? query.abortSignal(options.signal) : query;
}

export async function searchJobs(supabase: SupabaseClient, options: JobSearch) {
  const min = options.budget === "15K_40K" ? 15000 : options.budget === "40K_PLUS" ? 40000 : null;
  const max = options.budget === "15K_40K" ? 40000 : options.budget === "UNDER_15K" ? 14999.99 : null;
  const request = supabase.rpc("search_marketplace_projects", {
    p_query: options.query,
    p_category: options.category,
    p_skill: options.skill,
    p_budget_min: min,
    p_budget_max: max,
    p_experience: options.experience === "ALL" ? null : options.experience,
    p_type: options.jobType === "ALL" ? null : options.jobType,
    p_status: options.status,
    p_sort: options.sort.toLowerCase(),
    p_saved: options.saved,
    p_offset: options.page * JOB_PAGE_SIZE,
    p_limit: JOB_PAGE_SIZE + 1,
  }).select(JOB_SELECT);
  const response = await (options.signal ? request.abortSignal(options.signal) : request);
  let rows: ProjectRow[] = (response.data ?? []) as ProjectRow[];
  let bookmarksAvailable = true;
  if (isMissingDatabaseFeature(response.error)) {
    bookmarksAvailable = false;
    if (!options.saved) {
      let fallback = await searchProjectsWithFilters(supabase, options, min, max, true);
      if (isMissingDatabaseFeature(fallback.error)) fallback = await searchProjectsWithFilters(supabase, options, min, max, false);
      if (fallback.error) throw fallback.error;
      rows = (fallback.data ?? []) as ProjectRow[];
    }
  } else if (response.error) {
    throw response.error;
  }
  const jobs = rows.slice(0, JOB_PAGE_SIZE).map(mapJobRow);
  const ids = jobs.map((job) => job.id);
  const saved = new Set<string>();
  const applied = new Set<string>();
  let appliedAvailable = true;
  if (options.freelancerId && ids.length) {
    const [bookmarks, proposals] = await Promise.all([
      bookmarksAvailable
        ? supabase.from("saved_projects").select("project_id").eq("freelancer_id", options.freelancerId).in("project_id", ids)
        : null,
      supabase.from("proposals").select("project_id").eq("freelancer_id", options.freelancerId).in("project_id", ids),
    ]);
    if (bookmarks?.error) bookmarksAvailable = false;
    if (proposals.error) appliedAvailable = false;
    for (const item of bookmarks?.data ?? []) saved.add(item.project_id);
    for (const item of proposals.data ?? []) applied.add(item.project_id);
  }
  return { jobs, saved, applied, bookmarksAvailable, appliedAvailable, hasNext: rows.length > JOB_PAGE_SIZE };
}

export async function setJobSaved(supabase: SupabaseClient, freelancerId: string, projectId: string, saved: boolean) {
  const table = supabase.from("saved_projects");
  const { error } = saved
    ? await table.upsert({ freelancer_id: freelancerId, project_id: projectId }, {
        onConflict: "freelancer_id,project_id", ignoreDuplicates: true,
      })
    : await table.delete().eq("freelancer_id", freelancerId).eq("project_id", projectId);
  if (error) throw error;
}

export async function fetchClientProjects(
  supabase: SupabaseClient,
  clientId: string
): Promise<DraftJob[]> {
  const rows = await readAllRows((start, end) => supabase.from("projects").select(JOB_SELECT)
    .eq("client_id", clientId).order("created_at", { ascending: false }).order("id").range(start, end));
  return (rows as ProjectRow[]).map(mapProjectToDraft);
}

export interface NewJobInput {
  title: string;
  titleBn?: string;
  description: string;
  descriptionBn?: string;
  category: string;
  jobType: string;
  experienceLevel: string;
  budgetBdt: number;
  timelineDays: number;
  skills: string[];
}

export async function createJob(
  supabase: SupabaseClient,
  clientId: string,
  input: NewJobInput
): Promise<Job | null> {
  const { data, error } = await supabase
    .from("projects")
    .insert({
      client_id: clientId,
      title: input.title,
      title_bn: input.titleBn ?? null,
      description: input.description,
      description_bn: input.descriptionBn ?? null,
      category: input.category,
      job_type: input.jobType,
      experience_level: input.experienceLevel,
      budget_bdt: input.budgetBdt,
      budget_min: input.budgetBdt,
      budget_max: input.budgetBdt,
      timeline_days: input.timelineDays,
      skills_required: input.skills,
      status: "open",
    })
    .select(JOB_SELECT)
    .single();

  if (error) {
    console.error("createJob failed:", error.message);
    return null;
  }

  return mapJobRow(data as ProjectRow);
}

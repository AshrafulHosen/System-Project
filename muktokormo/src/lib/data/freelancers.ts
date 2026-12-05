import type { SupabaseClient } from "@supabase/supabase-js";
import type { Freelancer } from "@/types";
import { mapFreelancerRow, type FreelancerRow } from "@/lib/data/mappers";
import { isMissingDatabaseFeature, readAllRows, textSearchFilter } from "./postgrest";

const FREELANCER_SELECT =
  "id, display_name, title, location, avatar_url, rating, reviews_count, hourly_rate, is_nid_verified, skills, success_rate, bio, available";
const MARKETPLACE_COLUMNS = "experience_level,portfolio_urls";

export const TALENT_PAGE_SIZE = 12;

type TalentSearch = {
  query: string;
  rate: string;
  experience: string;
  minRating: number;
  available: boolean;
  savedBy: string | null;
  page: number;
  signal: AbortSignal;
};

async function searchTalentWithFilters(supabase: SupabaseClient, filters: TalentSearch, includeExperience: boolean) {
  const start = filters.page * TALENT_PAGE_SIZE;
  const fields = [FREELANCER_SELECT];
  if (includeExperience) fields.push(MARKETPLACE_COLUMNS);
  if (filters.savedBy) fields.push("saved_talent!inner(client_id)");
  let query = supabase.from("freelancers").select(fields.join(","));
  if (filters.savedBy) query = query.eq("saved_talent.client_id", filters.savedBy);
  if (filters.available) query = query.eq("available", true);
  if (includeExperience && filters.experience) query = query.eq("experience_level", filters.experience);
  if (filters.minRating) query = query.gt("reviews_count", 0).gte("rating", filters.minRating);
  if (filters.rate === "UNDER_1000") query = query.gt("hourly_rate", 0).lt("hourly_rate", 1000);
  if (filters.rate === "1000_2500") query = query.gte("hourly_rate", 1000).lte("hourly_rate", 2500);
  if (filters.rate === "2500_PLUS") query = query.gt("hourly_rate", 2500);
  const phrase = filters.query.trim().slice(0, 120);
  if (phrase) query = query.or(textSearchFilter(phrase, ["display_name", "title", "location"], "skills"));
  return query.order("rating", { ascending: false, nullsFirst: false })
    .order("reviews_count", { ascending: false }).order("id")
    .range(start, start + TALENT_PAGE_SIZE).abortSignal(filters.signal);
}

export async function searchTalent(supabase: SupabaseClient, filters: TalentSearch) {
  const response = await supabase.rpc("search_marketplace_talent", {
    p_query: filters.query,
    p_rate: filters.rate,
    p_experience: filters.experience || null,
    p_min_rating: filters.minRating || null,
    p_available: filters.available,
    p_saved: Boolean(filters.savedBy),
    p_offset: filters.page * TALENT_PAGE_SIZE,
    p_limit: TALENT_PAGE_SIZE + 1,
  }).abortSignal(filters.signal);
  let rows = (response.data ?? []) as FreelancerRow[];
  let experienceAvailable = true;
  if (isMissingDatabaseFeature(response.error)) {
    let fallback = await searchTalentWithFilters(supabase, filters, true);
    if (isMissingDatabaseFeature(fallback.error)) {
      experienceAvailable = false;
      fallback = await searchTalentWithFilters(supabase, filters, false);
    }
    if (fallback.error) throw fallback.error;
    rows = (fallback.data ?? []) as unknown as FreelancerRow[];
  } else if (response.error) {
    throw response.error;
  }
  return {
    profiles: rows.slice(0, TALENT_PAGE_SIZE).map(mapFreelancerRow),
    hasMore: rows.length > TALENT_PAGE_SIZE,
    experienceAvailable,
  };
}

export async function fetchSavedTalent(
  supabase: SupabaseClient,
  clientId: string
): Promise<Freelancer[]> {
  const fetch = (fields: string) => readAllRows((start, end) => supabase.from("saved_talent")
    .select(`freelancers(${fields})`).eq("client_id", clientId)
    .order("created_at", { ascending: false }).order("freelancer_id").range(start, end));
  const rows = await fetch(`${FREELANCER_SELECT},${MARKETPLACE_COLUMNS}`).catch((error) => {
    if (!isMissingDatabaseFeature(error)) throw error;
    return fetch(FREELANCER_SELECT);
  });
  return (rows as unknown as { freelancers: FreelancerRow | FreelancerRow[] | null }[])
    .map((row) => (Array.isArray(row.freelancers) ? row.freelancers[0] : row.freelancers))
    .filter((row): row is FreelancerRow => Boolean(row))
    .map(mapFreelancerRow);
}

export async function fetchSavedTalentIds(supabase: SupabaseClient, clientId: string) {
  const rows = await readAllRows((start, end) => supabase.from("saved_talent")
    .select("freelancer_id").eq("client_id", clientId).order("freelancer_id").range(start, end));
  return rows.map((row) => row.freelancer_id as string);
}

export async function saveTalent(
  supabase: SupabaseClient,
  clientId: string,
  freelancerId: string
): Promise<boolean> {
  const { error } = await supabase.from("saved_talent").upsert({
    client_id: clientId,
    freelancer_id: freelancerId,
  }, { onConflict: "client_id,freelancer_id", ignoreDuplicates: true });

  if (error) {
    console.error("saveTalent failed:", error.message);
    return false;
  }

  return true;
}

export async function unsaveTalent(
  supabase: SupabaseClient,
  clientId: string,
  freelancerId: string
): Promise<boolean> {
  const { error } = await supabase
    .from("saved_talent")
    .delete()
    .eq("client_id", clientId)
    .eq("freelancer_id", freelancerId);

  if (error) {
    console.error("unsaveTalent failed:", error.message);
    return false;
  }

  return true;
}

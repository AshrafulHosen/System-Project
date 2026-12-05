import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { countOpenJobs, searchJobs } from "@/lib/data/jobs";
import { searchTalent } from "@/lib/data/freelancers";
import { readAllRows } from "@/lib/data/postgrest";

const projectSearch = {
  query: "", category: null, skill: "", budget: "ALL", experience: "ALL", jobType: "ALL",
  status: "open", sort: "NEWEST", saved: false, page: 0, freelancerId: null,
};

function stubDatabase(handle: (url: URL) => Response) {
  return createClient("http://127.0.0.1:55321", "public-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input) => handle(new URL(String(input))) },
  });
}

test("project counts and lists work before the discovery migration", async () => {
  const jobs = [{ id: "job-1", title: "Build a marketplace", description: "Project scope" }];
  const db = stubDatabase((url) => {
    if (url.pathname.endsWith("/search_marketplace_projects")) return Response.json({ code: "PGRST202" }, { status: 404 });
    if (url.searchParams.has("visibility")) return Response.json({ code: "42703" }, { status: 400 });
    return Response.json(jobs, { headers: { "Content-Range": "0-0/1" } });
  });
  assert.equal(await countOpenJobs(db), 1);
  const result = await searchJobs(db, projectSearch);
  assert.deepEqual(result.jobs.map((job) => job.id), ["job-1"]);
  assert.equal(result.bookmarksAvailable, false);
  assert.equal((await searchJobs(db, { ...projectSearch, saved: true })).jobs.length, 0);
});

test("a bookmark or application lookup failure keeps public search results visible", async () => {
  const db = stubDatabase((url) => {
    if (url.pathname.endsWith("/search_marketplace_projects")) {
      return Response.json([{ id: "job-1", title: "Build a marketplace", description: "Scope" }]);
    }
    return Response.json({ code: "57014" }, { status: 500 });
  });
  const result = await searchJobs(db, { ...projectSearch, freelancerId: "test-freelancer" });
  assert.equal(result.jobs.length, 1);
  assert.equal(result.bookmarksAvailable, false);
  assert.equal(result.appliedAvailable, false);
});

test("the talent directory reads older profiles and preserves the saved-talent filter", async () => {
  const db = stubDatabase((url) => {
    if (url.pathname.endsWith("/search_marketplace_talent")) return Response.json({ code: "PGRST202" }, { status: 404 });
    assert.equal(url.searchParams.get("saved_talent.client_id"), "eq.client-1");
    assert.match(url.searchParams.get("select") ?? "", /saved_talent!inner/);
    if (url.searchParams.get("select")?.includes("portfolio_urls")) {
      return Response.json({ code: "42703" }, { status: 400 });
    }
    return Response.json([{ id: "freelancer-1", display_name: "Test freelancer" }]);
  });
  const result = await searchTalent(db, {
    query: "", rate: "ALL", experience: "", minRating: 0,
    savedBy: "client-1", available: true, page: 0, signal: new AbortController().signal,
  });
  assert.equal(result.profiles[0]?.id, "freelancer-1");
  assert.equal(result.experienceAvailable, false);
});

test("account list pagination reads every page and surfaces later page failures", async () => {
  const original = Array.from({ length: 251 }, (_, index) => index);
  assert.deepEqual(await readAllRows(async (start, end) => ({
    data: original.slice(start, end + 1), error: null,
  })), original);
  await assert.rejects(readAllRows(async (start, end) => (
    start ? { data: null, error: new Error("second page unavailable") }
      : { data: original.slice(start, end + 1), error: null }
  )), /second page unavailable/);
});

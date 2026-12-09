"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import ProfileReviews from "@/components/reviews/ProfileReviews";
import {
  searchTalent,
  fetchSavedTalentIds,
  saveTalent,
  unsaveTalent,
} from "@/lib/data/freelancers";
import useCurrentUser from "@/lib/hooks/useCurrentUser";
import { Freelancer } from "@/types";
import {
  Star,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  UserCheck,
  Search,
  Heart,
  MapPin,
  Award,
  X,
  MessageSquare,
} from "lucide-react";
import {
  Avatar,
  Badge,
  EmptyState,
  FreelancerCardSkeleton,
  Modal,
  Tabs,
} from "@/components/ui";

interface FreelancerDirectoryProps {
  lang: "en" | "bn";
  onHireDirect: (freelancerName: string) => void;
  externalSearchQuery?: string;
  onExternalSearchChange?: (query: string) => void;
}

export default function FreelancerDirectory({
  lang,
  onHireDirect,
  externalSearchQuery = "",
  onExternalSearchChange,
}: FreelancerDirectoryProps) {
  const supabase = useMemo(() => createClient(), []);
  const { clientId } = useCurrentUser();

  const [freelancers, setFreelancers] = useState<Freelancer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [localSearchQuery, setLocalSearchQuery] = useState(externalSearchQuery);
  const isControlledSearch = onExternalSearchChange !== undefined;
  const searchQuery = isControlledSearch ? externalSearchQuery : localSearchQuery;
  const setSearchQuery = (q: string) => {
    if (isControlledSearch) onExternalSearchChange(q);
    else setLocalSearchQuery(q);
  };
  const [rateFilter, setRateFilter] = useState<
    "ALL" | "UNDER_1000" | "1000_2500" | "2500_PLUS"
  >("ALL");
  const [experience, setExperience] = useState("");
  const [experienceAvailable, setExperienceAvailable] = useState(true);
  const [minRating, setMinRating] = useState(0);
  const [available, setAvailable] = useState(true);
  const [savedOnly, setSavedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [savedForClient, setSavedForClient] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<Freelancer | null>(null);
  const [profileModalTab, setProfileModalTab] = useState<
    "overview" | "portfolio" | "track"
  >("overview");

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await searchTalent(supabase, {
          query: searchQuery, rate: rateFilter, experience, minRating, available,
          savedBy: savedOnly ? clientId : null, page, signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setFreelancers(result.profiles);
          setHasMore(result.hasMore);
          setExperienceAvailable(result.experienceAvailable);
          if (!result.experienceAvailable && experience) {
            setExperience("");
            setPage(0);
          }
        }
      } catch {
        if (!controller.signal.aborted) setError("Unable to load talent. Try again.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [supabase, searchQuery, rateFilter, experience, minRating, available, savedOnly, clientId, page, revision]);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    void fetchSavedTalentIds(supabase, clientId).then((ids) => {
      if (cancelled) return;
      setSavedIds(ids);
      setSavedForClient(clientId);
      setBookmarkError(null);
    }).catch(() => {
      if (cancelled) return;
      setSavedForClient(null);
      setBookmarkError("Unable to load your saved talent. Try again.");
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, clientId, revision]);

  const handleToggleSave = async (e: React.MouseEvent, freelancerId: string) => {
    e.stopPropagation();
    if (!clientId || savedForClient !== clientId || savingId) return;
    setSavingId(freelancerId);
    setBookmarkError(null);
    const isCurrentlySaved = savedIds.includes(freelancerId);
    const ok = await (isCurrentlySaved
      ? unsaveTalent(supabase, clientId, freelancerId)
      : saveTalent(supabase, clientId, freelancerId));
    if (ok) {
      setSavedIds((prev) => isCurrentlySaved ? prev.filter((id) => id !== freelancerId) : [...prev, freelancerId]);
      if (savedOnly) {
        setPage(0);
        setRevision((value) => value + 1);
      }
    } else {
      setBookmarkError("Unable to update your saved talent. Try again.");
    }
    setSavingId(null);
  };

  const openProfileModal = (freelancer: Freelancer) => {
    setProfileModalTab("overview");
    setSelectedProfile(freelancer);
  };

  const en = lang === "en";
  const rateOptions = [
    { id: "ALL" as const, label: en ? "Any rate" : "সব রেট" },
    { id: "UNDER_1000" as const, label: "< ৳1,000/hr" },
    { id: "1000_2500" as const, label: "৳1k – ৳2.5k" },
    { id: "2500_PLUS" as const, label: "৳2,500+/hr" },
  ];

  return (
    <section id="freelancers-section" className="py-20 sm:py-24 bg-white border-t border-line text-ink scroll-mt-16">
      <div className="mk-container">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8 lg:mb-10">
          <div className="max-w-2xl">
            <span className="mk-eyebrow text-brand">{en ? "Find talent" : "ট্যালেন্ট খুঁজুন"}</span>
            <h2 className="mk-h2 mt-4 text-ink">
              {en ? "Find freelancers for your project" : "আপনার প্রকল্পের জন্য ফ্রিল্যান্সার খুঁজুন"}
            </h2>
          </div>
        </div>

        {/* Search & rate filter */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-6">
          <div className="relative flex-1 max-w-lg">
            <label htmlFor="talent-search" className="sr-only">
              {en ? "Search talent" : "ট্যালেন্ট খুঁজুন"}
            </label>
            <Search className="w-4 h-4 text-ink-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="talent-search"
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }}
              placeholder={en ? "Search by name, skill or city" : "নাম, দক্ষতা বা শহর লিখে খুঁজুন..."}
              className="w-full h-11 pl-10 pr-9 rounded-lg bg-white border border-line-strong text-sm text-ink placeholder:text-ink-4 focus:outline-none focus:border-brand focus:ring-4 focus:ring-brand/12"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setPage(0);
                }}
                aria-label={en ? "Clear search" : "খোঁজ মুছুন"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-ink-4 hover:text-ink hover:bg-subtle cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div role="group" aria-label={en ? "Hourly rate" : "রেট"} className="inline-flex items-center gap-1 p-1 rounded-lg bg-subtle border border-line overflow-x-auto max-w-full">
            {rateOptions.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={rateFilter === item.id}
                onClick={() => { setRateFilter(item.id); setPage(0); }}
                className={`h-8 px-3 rounded-md text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  rateFilter === item.id
                    ? "bg-white text-ink shadow-[0_1px_2px_rgba(16,24,40,0.08)] border border-line"
                    : "text-ink-3 hover:text-ink border border-transparent"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3 text-sm">
          {experienceAvailable && <select aria-label="Experience" value={experience}
            onChange={(event) => { setExperience(event.target.value); setPage(0); }} className="rounded-lg border border-line p-2">
            <option value="">Any experience</option>
            <option>Entry Level</option><option>Intermediate</option><option>Expert</option>
          </select>}
          <select aria-label="Minimum rating" value={minRating}
            onChange={(event) => { setMinRating(Number(event.target.value)); setPage(0); }} className="rounded-lg border border-line p-2">
            <option value={0}>Any rating</option><option value={4}>4 stars and up</option><option value={4.5}>4.5 stars and up</option>
          </select>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={available} onChange={(event) => { setAvailable(event.target.checked); setPage(0); }} /> Available only
          </label>
          {clientId && <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={savedOnly} onChange={(event) => { setSavedOnly(event.target.checked); setPage(0); }} /> Saved only
          </label>}
        </div>
        {clientId && bookmarkError && <p role="alert" className="mb-3 text-sm text-danger">
          {bookmarkError} <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button>
        </p>}
        {error && <p role="alert" className="mb-3 text-sm text-danger">
          {error} <button type="button" className="underline" onClick={() => setRevision((value) => value + 1)}>Retry</button>
        </p>}

        {/* Grid */}
        {error ? null : isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <FreelancerCardSkeleton />
            <FreelancerCardSkeleton />
            <FreelancerCardSkeleton />
          </div>
        ) : freelancers.length === 0 ? (
          <EmptyState
            icon={<UserCheck className="w-6 h-6" />}
            title={en ? "No matching freelancers found" : "কোনো ফ্রিল্যান্সার পাওয়া যায়নি"}
            description={
              en
                ? "Try adjusting your search or filters."
                : "অন্য কোনো দক্ষতা বা রেট দিয়ে খুঁজুন।"
            }
            action={
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setRateFilter("ALL");
                  setExperience("");
                  setMinRating(0);
                  setSavedOnly(false);
                  setAvailable(true);
                  setPage(0);
                }}
                className="h-10 px-4 rounded-lg bg-ink hover:bg-ink-hover text-white font-medium text-sm cursor-pointer"
              >
                {en ? "Reset talent filters" : "ফিল্টার রিসেট করুন"}
              </button>
            }
          />
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {freelancers.map((freelancer) => {
              const isSaved = savedIds.includes(freelancer.id);
              return (
                <li key={freelancer.id}>
                  <article className="group relative h-full bg-white border border-line hover:border-line-strong rounded-xl p-5 sm:p-6 flex flex-col transition-[border-color,box-shadow] duration-200 hover:shadow-[var(--mk-shadow-elevated)]">
                    <div className="flex items-start gap-3.5">
                      <div className="relative">
                        <Avatar src={freelancer.avatar} name={freelancer.name} className="w-14 h-14 rounded-lg text-base" />
                        {freelancer.isNidVerified && (
                          <span
                            className="absolute -bottom-1 -right-1 bg-brand text-white rounded-full p-0.5 ring-2 ring-white"
                            title={en ? "Identity verified" : "পরিচয় যাচাইকৃত"}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" aria-label={en ? "Identity verified" : "পরিচয় যাচাইকৃত"} />
                          </span>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-ink truncate">
                          <button
                            type="button"
                            onClick={() => openProfileModal(freelancer)}
                            className="text-left hover:text-brand transition-colors cursor-pointer after:absolute after:inset-0 after:rounded-xl"
                          >
                            {freelancer.name}
                          </button>
                        </h3>
                        <p className="text-[13px] text-ink-2 truncate mt-0.5">{freelancer.title}</p>
                        <p className="flex items-center gap-1 mt-1 text-[12px] text-ink-3 truncate">
                          <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {freelancer.location}
                        </p>
                      </div>
                      {clientId && (
                        <button
                          type="button"
                          onClick={(e) => handleToggleSave(e, freelancer.id)}
                          disabled={savedForClient !== clientId || savingId !== null}
                          aria-pressed={isSaved}
                          aria-label={isSaved ? (en ? "Remove from saved talent" : "সংরক্ষণ বাতিল") : en ? "Save talent" : "সংরক্ষণ করুন"}
                          className={`relative z-10 w-8 h-8 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                            isSaved
                              ? "bg-danger-soft border-danger-border text-danger-strong"
                              : "bg-white border-line text-ink-4 hover:text-danger-strong"
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 ${isSaved ? "fill-danger-strong" : ""}`} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <dl className="mt-4 grid grid-cols-2 gap-px bg-line rounded-lg overflow-hidden border border-line">
                      <div className="bg-canvas px-3 py-2">
                        <dt className="text-[11px] text-ink-4">{en ? "Rating" : "রেটিং"}</dt>
                        <dd className="mt-0.5 flex items-center gap-1 text-[13px] font-semibold text-ink mk-tabular">
                          {freelancer.reviewsCount > 0 ? (
                            <>
                              <Star className="w-3.5 h-3.5 fill-accent-bright text-accent-bright" aria-hidden="true" />
                              {freelancer.rating.toFixed(1)}
                              <span className="font-normal text-ink-4">({freelancer.reviewsCount})</span>
                            </>
                          ) : (
                            <span className="font-medium text-ink-3">{en ? "New" : "নতুন"}</span>
                          )}
                        </dd>
                      </div>
                      <div className="bg-canvas px-3 py-2">
                        <dt className="text-[11px] text-ink-4">{en ? "Job success" : "সাফল্য"}</dt>
                        <dd className="mt-0.5 text-[13px] font-semibold text-ink mk-tabular">{freelancer.successRate}%</dd>
                      </div>
                    </dl>

                    <p className="mt-4 text-[13.5px] text-ink-3 leading-relaxed line-clamp-3">{freelancer.bio}</p>

                    <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={en ? "Skills" : "দক্ষতা"}>
                      {freelancer.skills.slice(0, 5).map((skill) => (
                        <li key={skill} className="px-2 py-0.5 rounded-md text-[12px] font-medium bg-subtle text-ink-2">
                          {skill}
                        </li>
                      ))}
                    </ul>

                    <div className="mt-auto pt-5">
                      <div className="pt-4 border-t border-line flex items-end justify-between gap-3">
                        <div>
                          <span className="block text-[12px] text-ink-4">{en ? "Hourly rate" : "প্রতি ঘণ্টা"}</span>
                          <span className="text-lg font-semibold tracking-[-0.03em] text-ink mk-tabular">
                            ৳{freelancer.hourlyRateBdt.toLocaleString()}
                            <span className="text-[13px] font-normal text-ink-3">/hr</span>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onHireDirect(freelancer.name);
                          }}
                          className="relative z-10 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-ink hover:bg-ink-hover text-white font-medium text-[13px] transition-colors cursor-pointer"
                        >
                          {en ? "Invite" : "আমন্ত্রণ"}
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
        {!error && (page > 0 || hasMore) && (
          <nav aria-label="Talent pages" className="mt-5 flex justify-center gap-3 text-sm">
            <button type="button" disabled={page === 0 || isLoading} onClick={() => setPage((value) => value - 1)}
              className="rounded border border-line px-3 py-1.5 disabled:opacity-40">Previous</button>
            <span className="self-center">Page {page + 1}</span>
            <button type="button" disabled={!hasMore || isLoading} onClick={() => setPage((value) => value + 1)}
              className="rounded border border-line px-3 py-1.5 disabled:opacity-40">Next</button>
          </nav>
        )}
      </div>

      {/* Freelancer Full Profile Modal */}
      <Modal
        isOpen={!!selectedProfile}
        onClose={() => setSelectedProfile(null)}
        title={selectedProfile?.name || "Freelancer Profile"}
        subtitle={selectedProfile?.title}
        maxWidthClass="max-w-2xl"
      >
        {selectedProfile && (
          <div className="space-y-5">
            {/* Profile Header Block */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-4 border-b border-[rgba(16,24,40,0.08)]">
              <Avatar src={selectedProfile.avatar} name={selectedProfile.name} className="w-16 h-16 rounded-lg text-lg" />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {selectedProfile.isNidVerified && (
                    <Badge variant="verified">
                      <ShieldCheck className="w-3 h-3" /> Identity Verified
                    </Badge>
                  )}
                  <Badge variant="brand" pulse>
                    {selectedProfile.available ? "Available for new work" : "Unavailable for new work"}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-ink-3">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-ink-4" />
                    {selectedProfile.location}
                  </span>
                  <span className="inline-flex items-center gap-1 text-accent font-semibold mk-tabular">
                    <Star className="w-3.5 h-3.5 fill-accent-bright text-accent-bright" />
                    {selectedProfile.reviewsCount > 0
                      ? `${selectedProfile.rating.toFixed(1)} (${selectedProfile.reviewsCount} ${lang === "en" ? "reviews" : "রিভিউ"})`
                      : lang === "en" ? "No reviews yet" : "এখনো রিভিউ নেই"}
                  </span>
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <span className="text-[10px] uppercase tracking-[0.07em] text-ink-3 font-semibold block">
                  {lang === "en" ? "Hourly Rate" : "রেট"}
                </span>
                <span className="font-mono text-xl font-bold text-ink mk-tabular">
                  ৳{selectedProfile.hourlyRateBdt.toLocaleString()}
                  <span className="font-sans text-xs font-normal text-ink-3">/hr</span>
                </span>
              </div>
            </div>

            {/* Key Stats Strip */}
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg bg-canvas border border-line">
                <span className="text-[11px] text-ink-3 font-medium flex items-center gap-1">
                  <Award className="w-3.5 h-3.5 text-brand" />
                  {lang === "en" ? "Job Success" : "সাফল্যের হার"}
                </span>
                <span className="font-mono text-base font-bold text-ink mt-1 block mk-tabular">
                  {selectedProfile.successRate}%
                </span>
              </div>
              <div className="rounded-lg border border-line p-3 text-center">
                <span className="text-xs text-ink-3">Experience</span>
                <span className="mt-1 block text-sm font-semibold">{selectedProfile.experienceLevel ?? "Unspecified"}</span>
              </div>
              <div className="p-3.5 rounded-lg bg-canvas border border-line">
                <span className="text-[11px] text-ink-3 font-medium flex items-center gap-1">
                  <Star className="w-3.5 h-3.5 text-accent-bright" />
                  {lang === "en" ? "Reviews" : "ক্লায়েন্ট রিভিউ"}
                </span>
                <span className="font-mono text-base font-bold text-ink mt-1 block mk-tabular">
                  {selectedProfile.reviewsCount}
                </span>
              </div>
            </div>

            {/* Profile Section Tabs */}
            <Tabs
              activeId={profileModalTab}
              onChange={setProfileModalTab}
              items={[
                { id: "overview", label: lang === "en" ? "Overview & Skills" : "পরিচিতি ও দক্ষতা" },
                { id: "portfolio", label: lang === "en" ? "Service Readiness" : "সেবাসমূহ" },
                { id: "track", label: lang === "en" ? "Reviews" : "রিভিউ" },
              ]}
            />

            {profileModalTab === "overview" && (
              <div className="space-y-4">
                <div>
                  <h4 className="mk-eyebrow text-ink-4 mb-1.5">
                    {lang === "en" ? "Professional Biography" : "পেশাগত পরিচিতি"}
                  </h4>
                  <p className="text-xs sm:text-[13px] text-ink-2 leading-relaxed">
                    {selectedProfile.bio}
                  </p>
                </div>

                <div>
                  <h4 className="mk-eyebrow text-ink-4 mb-2">
                    {lang === "en" ? "Core skills" : "দক্ষতাসমূহ"}
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedProfile.skills.map((skill) => (
                      <span
                        key={skill}
                        className="px-3 py-1 rounded-lg text-xs font-semibold bg-brand-soft text-navy border border-brand-border"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {profileModalTab === "portfolio" && (
              selectedProfile.portfolioUrls?.length ? (
                <ul className="space-y-2">
                  {selectedProfile.portfolioUrls.map((url, index) => (
                    <li key={index}><a href={url} target="_blank" rel="noreferrer"
                      className="break-all text-sm text-brand underline">{url}</a></li>
                  ))}
                </ul>
              ) : <p className="text-sm text-ink-3">No public portfolio links.</p>
            )}

            {profileModalTab === "track" && (
              <ProfileReviews profileKind="freelancer" profileId={selectedProfile.id} lang={lang} />
            )}

            {/* Footer CTAs */}
            <div className="pt-3.5 border-t border-[rgba(16,24,40,0.08)] flex flex-wrap items-center justify-between gap-2.5">
              <Link
                href="/messages"
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-line-strong hover:bg-subtle text-sm font-medium text-ink"
              >
                <MessageSquare className="w-3.5 h-3.5 text-brand" />
                <span>{lang === "en" ? "Open Messages" : "মেসেজ করুন"}</span>
              </Link>

              <div className="flex items-center gap-2">
                {clientId && (
                  <button
                    type="button"
                    onClick={(e) => handleToggleSave(e, selectedProfile.id)}
                    disabled={savedForClient !== clientId || savingId !== null}
                    className={`inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-medium border transition-colors cursor-pointer ${
                      savedIds.includes(selectedProfile.id)
                        ? "bg-danger-soft border-danger-border text-danger-strong"
                        : "bg-white border-[rgba(16,24,40,0.13)] text-ink-2 hover:bg-canvas"
                    }`}
                  >
                    <Heart
                      className={`w-3.5 h-3.5 ${
                        savedIds.includes(selectedProfile.id) ? "fill-danger-strong" : ""
                      }`}
                    />
                    <span>
                      {savedIds.includes(selectedProfile.id) ? "Saved" : "Save Talent"}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const name = selectedProfile.name;
                    setSelectedProfile(null);
                    onHireDirect(name);
                  }}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-brand hover:bg-brand-hover text-white font-medium text-sm cursor-pointer"
                >
                  <span>
                    {lang === "en" ? "Post Job & Invite" : "কাজ পোস্ট ও আমন্ত্রণ"}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}

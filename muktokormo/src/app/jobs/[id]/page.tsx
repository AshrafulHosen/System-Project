"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Briefcase,
  Clock,
  Send,
  ShieldCheck,
  Star,
  CheckCircle2,
  Wallet,
  ChevronRight,
  Users,
  MessageSquare,
  Lock,
  ExternalLink,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import useCurrentUser from "@/lib/hooks/useCurrentUser";
import { dhakaDate, fetchOpenJobs, fetchJobById } from "@/lib/data/jobs";
import { acceptProposal, fetchProposalsForJob, submitProposal, updateProposalStatus, withdrawProposal } from "@/lib/data/proposals";
import BidModal from "@/components/BidModal";
import { formatBdt } from "@/lib/format";
import { validPortfolioLinks } from "@/lib/data/freelancer-profile";
import type { Job, JobBid } from "@/types";
import Logo from "@/components/Logo";
import ProjectFiles from "@/components/projects/ProjectFiles";
import ProjectListingActions from "@/components/projects/ProjectListingActions";

/* ─── Helpers ─────────────────────────────────────────────── */
function StatusBadge({ status }: { status: JobBid["status"] }) {
  const map: Record<JobBid["status"], { label: string; cls: string }> = {
    PENDING:     { label: "Pending",     cls: "bg-subtle text-ink-2 border border-line" },
    SHORTLISTED: { label: "Shortlisted", cls: "bg-accent-soft text-accent border border-accent/25" },
    ACCEPTED:    { label: "Accepted",    cls: "bg-brand-soft text-navy border border-brand/25" },
    REJECTED:    { label: "Rejected",    cls: "bg-danger-soft text-danger border border-danger/20" },
    WITHDRAWN: { label: "Withdrawn", cls: "bg-subtle text-ink-2 border border-line" },
    EXPIRED: { label: "Expired", cls: "bg-subtle text-ink-2 border border-line" },
  };
  const { label, cls } = map[status] ?? map.PENDING;
  return <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${cls}`}>{label}</span>;
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { role, freelancerId, clientId, isNidVerified, loading: userLoading } = useCurrentUser();

  const [job, setJob] = useState<Job | null>(null);
  const [relatedJobs, setRelatedJobs] = useState<Job[]>([]);
  const [proposals, setProposals] = useState<JobBid[]>([]);
  const [jobLoading, setJobLoading] = useState(true);
  const [loadedJobId, setLoadedJobId] = useState<string | null>(null);
  const [jobError, setJobError] = useState(false);
  const [jobRetry, setJobRetry] = useState(0);
  const [proposalRetry, setProposalRetry] = useState(0);
  const [proposalLoad, setProposalLoad] = useState<{ key: string; error: boolean }>({ key: "", error: false });
  const [bidModalOpen, setBidModalOpen] = useState(false);
  const [myBid, setMyBid] = useState<JobBid | null>(null);
  const [proposalNotice, setProposalNotice] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const isOwner = role === "client" && Boolean(clientId) && job?.id === id && job.clientId === clientId;
  const isFreelancer = role === "freelancer";
  const canReadProposals = isOwner || Boolean(freelancerId);
  const proposalKey = JSON.stringify([id, clientId, freelancerId, proposalRetry]);
  const proposalsLoading = canReadProposals && proposalLoad.key !== proposalKey;
  const proposalsError = proposalLoad.key === proposalKey && proposalLoad.error;

  // Load job
  useEffect(() => {
    let cancelled = false;
    void fetchJobById(supabase, id).then((direct) => {
      if (cancelled) return;
      setJob(direct);
      setJobError(false);
    }).catch(() => {
      if (!cancelled) setJobError(true);
    }).finally(() => {
      if (!cancelled) {
        setLoadedJobId(id);
        setJobLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [supabase, id, jobRetry]);

  // Load up to 3 related open jobs
  useEffect(() => {
    if (!job) return;
    let cancelled = false;
    (async () => {
      const all = await fetchOpenJobs(supabase);
      if (cancelled) return;
      const candidates = all.filter((j) => j.id !== job.id);
      const sameCategory = candidates.filter((j) => j.category === job.category);
      const others = candidates.filter((j) => j.category !== job.category);
      setRelatedJobs([...sameCategory, ...others].slice(0, 3));
    })();
    return () => { cancelled = true; };
  }, [supabase, job]);

  // Load proposals (for client owner) or check my bid (for freelancer)
  useEffect(() => {
    if (userLoading || !id || !canReadProposals) return;
    let cancelled = false;
    void fetchProposalsForJob(supabase, id).then((bids) => {
      if (cancelled) return;
      setProposals(bids);
      setMyBid(freelancerId ? bids.find((bid) => bid.freelancerId === freelancerId) ?? null : null);
      setProposalLoad({ key: proposalKey, error: false });
    }).catch(() => {
      if (!cancelled) setProposalLoad({ key: proposalKey, error: true });
    });
    return () => { cancelled = true; };
  }, [supabase, id, freelancerId, userLoading, canReadProposals, proposalKey]);

  const handleUpdateStatus = async (proposalId: string, status: JobBid["status"]) => {
    setUpdatingId(proposalId);
    setProposalNotice(null);
    if (status === "ACCEPTED") {
      const result = await acceptProposal(proposalId);
      if (result.contractId) router.push(`/contracts/${result.contractId}`);
      else setProposalNotice(result.error ?? "Unable to award the project.");
    } else if ((status === "PENDING" || status === "SHORTLISTED" || status === "REJECTED")
      && await updateProposalStatus(proposalId, status)) {
      setProposalRetry((value) => value + 1);
    } else {
      setProposalNotice("Unable to update this proposal.");
    }
    setUpdatingId(null);
  };

  const handleWithdraw = async (proposalId: string) => {
    setUpdatingId(proposalId);
    const withdrawn = await withdrawProposal(proposalId);
    if (withdrawn) {
      setMyBid((bid) => bid ? { ...bid, status: "WITHDRAWN" } : null);
      setProposalRetry((value) => value + 1);
    }
    setProposalNotice(withdrawn ? "Proposal withdrawn." : "Unable to withdraw this proposal.");
    setUpdatingId(null);
  };

  const backHref = role === "client" ? "/dashboard/client" : "/dashboard/freelancer";

  if (jobLoading || userLoading || loadedJobId !== id) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-4 border-brand border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!job || jobError) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-4 px-4 text-center">
        <div className="w-12 h-12 rounded-xl bg-subtle border border-line flex items-center justify-center">
          <Briefcase className="w-6 h-6 text-ink-3" />
        </div>
        <p role={jobError ? "alert" : undefined} className="text-sm font-semibold text-ink-2">
          {jobError ? "Could not load this project." : "Job not found."}
        </p>
        {jobError && <button type="button" className="text-sm font-semibold text-brand underline" onClick={() => {
          setJobLoading(true);
          setJobRetry((value) => value + 1);
        }}>Retry</button>}
        <Link href={backHref} className="text-xs font-semibold text-brand hover:text-navy hover:underline">
          ← Back to dashboard
        </Link>
      </div>
    );
  }

  const alreadyBid = !!myBid;

  const canApply = !proposalsLoading && !proposalsError && job.listingStatus === "open"
    && (!job.applicationDeadline || job.applicationDeadline >= dhakaDate());

  return (
    <div className="min-h-screen bg-canvas">
      {/* Topbar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-line">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href={backHref} className="flex items-center gap-1.5 text-xs font-semibold text-ink-2 hover:text-ink transition-colors shrink-0">
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </Link>
            <span className="text-[rgba(16,24,40,0.18)] shrink-0">|</span>
            <Link href="/" className="shrink-0"><Logo size="sm" /></Link>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isFreelancer && canApply && !alreadyBid && (
              isNidVerified ? (
                <button onClick={() => setBidModalOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-navy hover:bg-brand text-white text-xs font-semibold shadow-xs transition-all cursor-pointer">
                  <Send className="w-3.5 h-3.5" />
                  <span>Submit Proposal</span>
                </button>
              ) : (
                <Link href="/dashboard/freelancer#verification"
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg border border-line bg-white hover:bg-subtle text-ink-2 text-xs font-semibold transition-all">
                  <ShieldCheck className="w-3.5 h-3.5 text-brand" />
                  <span>Verify Account to Bid</span>
                </Link>
              )
            )}
            {isFreelancer && alreadyBid && (
              myBid?.status === "ACCEPTED" ? (
                <Link
                  href={`/dashboard/freelancer?tab=messages&threadId=${myBid.id}#messages`}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy hover:bg-brand text-white text-xs font-semibold shadow-xs transition-all cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Bid Accepted · Chat Live</span>
                </Link>
              ) : (
                <span className="px-3 py-1.5 rounded-lg bg-accent-soft border border-accent/25 text-accent text-xs font-semibold flex items-center gap-1.5">
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>Bid Pending Review · Chat Locked</span>
                </span>
              )
            )}
            {isOwner && (
              <Link href="/post-job"
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-navy hover:bg-brand text-white text-xs font-semibold shadow-xs transition-all">
                <Briefcase className="w-3.5 h-3.5" />
                <span>Post New Job</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left — job details */}
        <div className="lg:col-span-2 space-y-5">
          {/* Title card */}
          <div className="bg-white border border-line rounded-xl p-6 shadow-xs">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="min-w-0 flex-1">
                <span className="mk-eyebrow text-navy bg-brand-soft px-2.5 py-1 rounded-full border border-brand/20 inline-block">
                  {job.category}
                </span>
                <h1 className="text-xl sm:text-2xl font-semibold text-ink tracking-tight leading-snug mt-2">{job.title}</h1>
                {job.titleBn && <p className="text-sm text-ink-3 mt-1">{job.titleBn}</p>}
              </div>
              <span className={`shrink-0 px-2.5 py-1 rounded-full mk-eyebrow border ${
                job.status === "OPEN"
                  ? "bg-brand-soft text-navy border-brand/25"
                  : "bg-subtle text-ink-3 border-line"
              }`}>{job.listingStatus?.replaceAll("_", " ") ?? job.status}</span>
            </div>

            <div className="flex flex-wrap gap-x-5 gap-y-2.5 mt-5 pt-4 border-t border-line text-xs text-ink-3">
              <span className="flex items-center gap-1.5 font-mono mk-tabular font-semibold text-ink">
                <Wallet className="w-3.5 h-3.5 text-brand" />{job.budgetMinBdt && job.budgetMinBdt !== job.budgetMaxBdt ? `${formatBdt(job.budgetMinBdt)} ? ${formatBdt(job.budgetBdt)}` : formatBdt(job.budgetBdt)}
              </span>
              <span className="flex items-center gap-1.5 font-mono mk-tabular">
                <Clock className="w-3.5 h-3.5 text-ink-3" />{job.deadlineDays} days delivery
              </span>
              <span className="flex items-center gap-1.5 font-mono mk-tabular">
                <Send className="w-3.5 h-3.5 text-ink-3" />{proposals.length} proposal{proposals.length !== 1 ? "s" : ""}
              </span>
              <span className="flex items-center gap-1.5">
                <Briefcase className="w-3.5 h-3.5 text-ink-3" />{job.experienceLevel}
              </span>
              <span className="flex items-center gap-1.5 font-mono mk-tabular">
                <Star className="w-3.5 h-3.5 text-accent fill-accent" />Client rating {job.clientRating.toFixed(1)}
              </span>
              {job.clientVerified && (
                <span className="flex items-center gap-1 text-brand font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />Identity Verified Client
                </span>
              )}
            </div>
            {isOwner && <ProjectListingActions id={job.id} status={job.listingStatus ?? ""} onChange={() => {
              setJobRetry((value) => value + 1);
            }} />}
          </div>

          {/* Description */}
          <div className="bg-white border border-line rounded-xl p-6 shadow-xs space-y-4">
            <h2 className="text-sm font-semibold text-ink">Job Description</h2>
            <p className="text-sm text-ink-2 leading-relaxed whitespace-pre-wrap">{job.description}</p>
            {job.additionalRequirements && <div className="text-sm text-ink-2 whitespace-pre-wrap"><strong>Additional requirements</strong><p>{job.additionalRequirements}</p></div>}
            {job.applicationDeadline && <p className="text-xs">Apply by {job.applicationDeadline} (Dhaka time)</p>}
            {job.deliveryDeadline && <p className="text-xs">Delivery deadline {job.deliveryDeadline}</p>}
            {job.descriptionBn && (
              <p className="text-sm text-ink-3 leading-relaxed whitespace-pre-wrap border-t border-line pt-4">{job.descriptionBn}</p>
            )}
          </div>

          {/* Client attachments: owner manages, hired freelancer downloads, others see a count */}
          {/^[0-9a-f-]{36}$/i.test(job.id) && <ProjectFiles projectId={job.id} />}

          {/* Skills */}
          {job.skills.length > 0 && (
            <div className="bg-white border border-line rounded-xl p-6 shadow-xs">
              <h2 className="text-sm font-semibold text-ink mb-3">Required Skills</h2>
              <div className="flex flex-wrap gap-2">
                {job.skills.map(s => (
                  <span key={s} className="px-3 py-1.5 rounded-lg bg-subtle border border-line text-ink-2 text-xs font-semibold">{s}</span>
                ))}
              </div>
            </div>
          )}

          {canReadProposals && <div className="bg-white border border-line rounded-xl p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                <Users className="w-4 h-4 text-brand" />
                <span>
                  {isOwner ? "Proposals Received" : "Your proposal"}
                  {" "}
                  <span className="font-mono mk-tabular text-ink-3">({proposals.length})</span>
                </span>
              </h2>
            </div>

            {proposalsLoading ? <p role="status" className="text-sm text-ink-3">Loading proposals…</p>
              : proposalsError ? <p role="alert" className="text-sm text-danger">
                Could not load proposals.{" "}
                <button type="button" className="underline" onClick={() => setProposalRetry((value) => value + 1)}>Retry</button>
              </p> : proposals.length === 0 ? (
              <div className="py-8 text-center bg-canvas border border-dashed border-line-strong rounded-lg">
                <Send className="w-7 h-7 text-ink-4 mx-auto mb-2" />
                <p className="text-xs font-semibold text-ink-2">{isOwner ? "No proposals received." : "You have no proposal for this project."}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {proposals.map(bid => (
                  <div key={bid.id} className={`border rounded-xl p-4 transition-all ${
                    bid.status === "ACCEPTED" ? "border-brand/40 bg-brand-soft/55" :
                    bid.status === "SHORTLISTED" ? "border-accent/35 bg-accent-soft/45" :
                    "border-line bg-white hover:border-brand/35"
                  }`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <img src={bid.freelancerAvatar} alt={bid.freelancerName}
                          className="w-10 h-10 rounded-full object-cover ring-2 ring-brand/20 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-ink">{bid.freelancerName}</span>
                            {bid.isNidVerified && (
                              <span className="text-[10px] font-semibold text-brand bg-brand-soft px-1.5 py-0.5 rounded-md flex items-center gap-0.5">
                                <ShieldCheck className="w-3 h-3" />NID
                              </span>
                            )}
                            <StatusBadge status={bid.status} />
                          </div>
                          <p className="text-[11px] text-ink-3 mt-0.5">{bid.freelancerTitle}</p>
                          <p className="text-[11px] text-ink-3 font-mono mk-tabular flex items-center gap-1 mt-0.5">
                            <Star className="w-3 h-3 text-accent fill-accent" />{bid.freelancerRating.toFixed(1)} · {bid.freelancerReviewsCount} reviews
                          </p>
                          {/* Show cover letter only to client */}
                          {isOwner && (
                            <details className="mt-2 space-y-2 text-xs text-ink-2">
                              <summary className="cursor-pointer font-semibold">Read proposal</summary>
                              <p className="whitespace-pre-wrap break-words">{bid.coverLetter}</p>
                              {bid.relevantSkills?.length ? <p>Skills: {bid.relevantSkills.join(", ")}</p> : null}
                              {validPortfolioLinks(bid.portfolioLinks ?? []).map((url) => (
                                <a href={url} target="_blank" rel="noreferrer" key={url} className="block break-all text-brand underline">{url}</a>
                              ))}
                              {bid.screeningAnswers?.map((answer, index) => (
                                <div key={index}><p className="font-semibold">{job.screeningQuestions?.[index] ?? `Question ${index + 1}`}</p>
                                  <p className="whitespace-pre-wrap break-words">{answer}</p></div>
                              ))}
                              {bid.milestones?.map((item) => <p key={item.id}>{item.title} · {formatBdt(item.amountBdt)} · {item.deliveryDays} days</p>)}
                            </details>
                          )}
                          {/* Show own cover to freelancer */}
                          {isFreelancer && bid.freelancerId === freelancerId && (
                            <p className="text-xs text-ink-2 mt-2 line-clamp-2 italic">&quot;{bid.coverLetter}&quot;</p>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div className="text-sm font-mono mk-tabular font-semibold text-ink">{formatBdt(bid.bidAmountBdt)}</div>
                        <div className="text-[10px] font-mono mk-tabular text-ink-3">{bid.deliveryDays}d delivery</div>
                        <div className="text-[10px] font-mono mk-tabular text-ink-4 mt-0.5">{bid.submittedAt}</div>
                      </div>
                    </div>

                    {/* Client actions */}
                    {isOwner && bid.status === "PENDING" && (
                      <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-line">
                        <button disabled={updatingId === bid.id}
                          onClick={() => handleUpdateStatus(bid.id, "SHORTLISTED")}
                          className="px-3 py-1.5 rounded-lg bg-accent-soft hover:bg-accent-soft/80 border border-accent/25 text-accent text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50">
                          Shortlist
                        </button>
                        <button disabled={updatingId === bid.id}
                          onClick={() => handleUpdateStatus(bid.id, "ACCEPTED")}
                          className="px-3 py-1.5 rounded-lg bg-navy hover:bg-brand text-white text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />Hire & Open Workspace
                        </button>
                        <button disabled={updatingId === bid.id}
                          onClick={() => handleUpdateStatus(bid.id, "REJECTED")}
                          className="px-3 py-1.5 rounded-lg bg-subtle hover:bg-danger-soft hover:text-danger text-ink-3 text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50">
                          Decline
                        </button>
                      </div>
                    )}
                    {isOwner && bid.status === "SHORTLISTED" && (
                      <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-accent/20">
                        <button type="button" disabled={updatingId === bid.id} onClick={() => handleUpdateStatus(bid.id, "PENDING")}
                          className="rounded-lg border border-line px-3 py-1.5 text-[10px] font-semibold">Remove shortlist</button>
                        <button disabled={updatingId === bid.id}
                          onClick={() => handleUpdateStatus(bid.id, "ACCEPTED")}
                          className="px-3 py-1.5 rounded-lg bg-navy hover:bg-brand text-white text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />Hire & Open Workspace
                        </button>
                        <button disabled={updatingId === bid.id}
                          onClick={() => handleUpdateStatus(bid.id, "REJECTED")}
                          className="px-3 py-1.5 rounded-lg bg-subtle hover:bg-danger-soft hover:text-danger text-ink-3 text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-50">
                          Decline
                        </button>
                      </div>
                    )}
                    {isOwner && bid.status === "ACCEPTED" && (
                      <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-brand/20 flex-wrap">
                        <span className="text-[11px] font-semibold text-navy flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-brand" />
                          Hired · 1-to-1 Workspace Active
                        </span>
                        <Link
                          href="/dashboard/client?tab=messages#messages"
                          className="px-3 py-1.5 rounded-lg bg-navy hover:bg-brand text-white text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                        >
                          <MessageSquare className="w-3 h-3" />
                          Message Freelancer
                        </Link>
                      </div>
                    )}

                    {/* Freelancer actions for own bid */}
                    {isFreelancer && bid.freelancerId === freelancerId && (
                      <div className="mt-3 pt-3 border-t border-line">
                        {bid.status === "ACCEPTED" ? (
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] font-semibold text-navy flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-brand" />
                              Proposal Accepted · 1-to-1 Workspace Chat Unlocked
                            </span>
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/dashboard/freelancer?tab=messages&threadId=${bid.id}#messages`}
                                className="px-3.5 py-1.5 rounded-lg bg-navy hover:bg-brand text-white text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs"
                              >
                                <MessageSquare className="w-3 h-3" />
                                Chat with Client
                              </Link>
                              <Link
                                href={`/messages?contractId=ctr-${bid.id}`}
                                className="px-3 py-1.5 rounded-lg bg-subtle hover:bg-brand-soft text-ink-2 hover:text-navy text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1"
                              >
                                <span>Full Messenger</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </Link>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[11px] font-semibold text-accent flex items-center gap-1.5 bg-accent-soft border border-accent/20 rounded-lg px-3 py-1.5">
                            <Lock className="w-3.5 h-3.5 shrink-0" />
                            <span>Messaging locked until client accepts your proposal</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>}

          {/* ── Related Jobs section ── */}
          {relatedJobs.length > 0 && (
            <div className="bg-white border border-line rounded-xl p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-ink">Related Open Jobs</h2>
                <Link
                  href="/#jobs-section"
                  className="text-[11px] font-semibold text-brand hover:text-navy flex items-center gap-0.5"
                >
                  <span>Browse all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {relatedJobs.map((rj) => (
                  <Link
                    key={rj.id}
                    href={`/jobs/${rj.id}`}
                    className="group bg-canvas hover:bg-white border border-line hover:border-brand/40 rounded-lg p-4 transition-all flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <span className="inline-block mk-eyebrow text-navy bg-brand-soft px-2 py-0.5 rounded-full border border-brand/15">
                        {rj.category}
                      </span>
                      <h3 className="text-xs font-semibold text-ink group-hover:text-brand transition-colors line-clamp-2 leading-snug">
                        {rj.title}
                      </h3>
                    </div>
                    <div className="pt-2 border-t border-line flex items-center justify-between text-[11px]">
                      <span className="font-mono mk-tabular font-semibold text-ink">
                        {formatBdt(rj.budgetBdt)}
                      </span>
                      <span className="font-mono mk-tabular text-ink-3">
                        {rj.deadlineDays}d
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right sidebar */}
        <div className="space-y-4">
          {/* Client info */}
          <div className="bg-white border border-line rounded-xl p-5 shadow-xs space-y-3">
            <h3 className="text-[11px] font-semibold text-ink-3 uppercase tracking-wider">About the Client</h3>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-brand-soft border border-brand/20 text-navy flex items-center justify-center text-xs font-semibold shrink-0">
                {(job.clientName || "C")[0].toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink truncate">{job.clientName}</p>
                <p className="text-[11px] text-ink-3 truncate">{job.clientLocation}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <Star className="w-3.5 h-3.5 text-accent fill-accent" />
              <span className="font-mono mk-tabular font-semibold text-ink">{job.clientRating.toFixed(1)}</span>
              {job.clientVerified && (
                <span className="ml-2 flex items-center gap-1 text-brand font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />Identity Verified
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono mk-tabular text-ink-4">Posted {job.postedAt}</p>
          </div>

          {/* Bid summary (freelancer) */}
          {isFreelancer && (
            <div className="bg-white border border-line rounded-xl p-5 shadow-xs space-y-3">
              <h3 className="text-[11px] font-semibold text-ink-3 uppercase tracking-wider">Budget</h3>
              <p className="text-2xl font-mono mk-tabular font-semibold text-ink">{job.budgetMinBdt && job.budgetMinBdt !== job.budgetMaxBdt ? `${formatBdt(job.budgetMinBdt)} ? ${formatBdt(job.budgetBdt)}` : formatBdt(job.budgetBdt)}</p>
              <p className="text-[11px] font-mono mk-tabular text-ink-3">{job.jobType} · {job.deadlineDays} day deadline</p>
              {!alreadyBid ? (
                isNidVerified ? (
                  <button onClick={() => setBidModalOpen(true)}
                    className="w-full py-2.5 rounded-lg bg-navy hover:bg-brand text-white text-xs font-semibold shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1.5">
                    <Send className="w-3.5 h-3.5" />Submit Proposal
                  </button>
                ) : (
                  <Link href="/dashboard/freelancer#verification"
                    className="w-full py-2.5 rounded-lg border border-line bg-canvas hover:bg-subtle text-ink-2 text-xs font-semibold transition-all flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-brand" />Verify Account to Bid
                  </Link>
                )
              ) : (
                <div className="p-3 bg-brand-soft border border-brand/20 rounded-lg text-center space-y-1.5">
                  <p className="text-xs font-mono mk-tabular font-semibold text-navy">✓ You bid {formatBdt(myBid!.bidAmountBdt)}</p>
                  <StatusBadge status={myBid!.status} />
                  {(myBid?.status === "PENDING" || myBid?.status === "SHORTLISTED") && (
                    <div className="flex flex-wrap gap-2">
                      {canApply && myBid.status === "PENDING" && <button type="button" onClick={() => setBidModalOpen(true)}
                        className="rounded border border-line px-2 py-1">Edit proposal</button>}
                      <button type="button" disabled={updatingId !== null} onClick={() => void handleWithdraw(myBid.id)}
                        className="rounded border border-line px-2 py-1 text-danger">Withdraw proposal</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Proposal count (client) */}
          {isOwner && (
            <div className="bg-white border border-line rounded-xl p-5 shadow-xs space-y-3">
              <h3 className="text-[11px] font-semibold text-ink-3 uppercase tracking-wider">Proposals</h3>
              <p className="text-2xl font-mono mk-tabular font-semibold text-ink">{proposals.length}</p>
              <p className="text-[11px] font-mono mk-tabular text-ink-3">
                {proposals.filter(p => p.status === "SHORTLISTED").length} shortlisted ·{" "}
                {proposals.filter(p => p.status === "ACCEPTED").length} accepted
              </p>
              <Link href="/dashboard/client"
                className="w-full py-2.5 rounded-lg bg-subtle hover:bg-brand-soft text-ink hover:text-navy text-xs font-semibold transition-all flex items-center justify-center gap-1.5">
                <ChevronRight className="w-3.5 h-3.5" />Back to Dashboard
              </Link>
            </div>
          )}

          {/* Escrow notice */}
          <div className="mk-dark-card rounded-xl p-5 text-white space-y-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-brand-light" />
              <span className="mk-eyebrow text-brand-soft">BDT Escrow Protection</span>
            </div>
            <p className="text-[11px] text-white/75 leading-relaxed">
              Payment is held securely in escrow and released only after you approve the delivered work.
            </p>
          </div>
        </div>
      </main>

      {proposalNotice && <p role="status" className="fixed bottom-5 right-5 z-[70] max-w-sm rounded-lg border border-line bg-white px-4 py-3 text-ink shadow">{proposalNotice}</p>}
      {bidModalOpen && (
        <BidModal job={job} isOpen lang="en" initialBid={myBid ?? undefined}
          onClose={() => setBidModalOpen(false)}
          onSubmitBid={async (submission) => {
            if (!freelancerId) return "Sign in with a freelancer account to apply.";
            const result = await submitProposal(supabase, {
              ...submission, freelancerId, biddingType: submission.biddingType ?? "PROJECT",
              payoutMethod: "BKASH", payoutAccount: "",
            }, myBid?.id);
            if (result.error) return result.error;
            if (result.proposal) setMyBid(result.proposal);
            setProposalRetry((value) => value + 1);
            return null;
          }}
        />
      )}
    </div>
  );
}

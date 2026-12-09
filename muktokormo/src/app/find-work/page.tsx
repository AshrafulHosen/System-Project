"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import JobFeed from "@/components/JobFeed";
import BidModal from "@/components/BidModal";
import JobBidsModal from "@/components/JobBidsModal";
import MyBidsDrawer from "@/components/MyBidsDrawer";
import EscrowModal from "@/components/EscrowModal";
import Footer from "@/components/Footer";
import { createClient } from "@/lib/supabase/client";
import useCurrentUser from "@/lib/hooks/useCurrentUser";
import { fetchOpenJobs } from "@/lib/data/jobs";
import {
  acceptProposal,
  fetchMyJobBids,
  fetchProposalsForJob,
  submitProposal,
  updateProposalStatus,
  withdrawProposal,
} from "@/lib/data/proposals";
import { Job, JobBid, ProposalSubmission } from "@/types";

function FindWorkContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const { freelancerId, clientId, isNidVerified } = useCurrentUser();

  const urlQuery = searchParams.get("q") ?? "";
  const urlCategory = searchParams.get("category");

  const [lang, setLang] = useState<"en" | "bn">("en");
  const [searchQuery, setSearchQuery] = useState(urlQuery);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(urlCategory);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobsRevision, setJobsRevision] = useState(0);
  const [bids, setBids] = useState<JobBid[]>([]);
  const [myBids, setMyBids] = useState<JobBid[]>([]);
  const [myBidsFailed, setMyBidsFailed] = useState(false);
  const [myBidsRetry, setMyBidsRetry] = useState(0);
  const [proposalNotice, setProposalNotice] = useState<string | null>(null);

  const [selectedBidJob, setSelectedBidJob] = useState<Job | null>(null);
  const [selectedJobForBids, setSelectedJobForBids] = useState<Job | null>(null);
  const [isMyBidsOpen, setIsMyBidsOpen] = useState(false);
  const [escrowJob, setEscrowJob] = useState<Job | null>(null);
  const [escrowContractId, setEscrowContractId] = useState<string | undefined>(undefined);
  const [escrowCustomAmount, setEscrowCustomAmount] = useState<number | undefined>(undefined);
  const [escrowFreelancerName, setEscrowFreelancerName] = useState<string | undefined>(undefined);

  // Sync when navigating between /find-work?q=... links via Navbar
  const [prevUrlParams, setPrevUrlParams] = useState(`${urlQuery}|${urlCategory ?? ""}`);
  const currentUrlParams = `${urlQuery}|${urlCategory ?? ""}`;
  if (prevUrlParams !== currentUrlParams) {
    setPrevUrlParams(currentUrlParams);
    setSearchQuery(urlQuery);
    setSelectedCategory(urlCategory);
  }

  useEffect(() => {
    let cancelled = false;
    void fetchOpenJobs(supabase).then((liveJobs) => {
      if (!cancelled) setJobs(liveJobs);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    if (!freelancerId) return;
    let cancelled = false;
    void fetchMyJobBids(supabase, freelancerId)
      .then((liveBids) => {
        if (cancelled) return;
        setMyBids(liveBids);
        setMyBidsFailed(false);
      })
      .catch(() => {
        if (!cancelled) setMyBidsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, freelancerId, myBidsRetry]);

  const handleSubmitBid = async (submission: ProposalSubmission) => {
    if (!freelancerId) return "Sign in with a freelancer account to apply.";
    const result = await submitProposal(supabase, {
      ...submission, freelancerId, biddingType: submission.biddingType ?? "PROJECT",
      payoutMethod: submission.payoutMethod ?? "BKASH", payoutAccount: "",
    });
    if (result.error) return result.error;
    const newBid = result.proposal;
    if (!newBid) return "Reload the project to see your proposal.";

    setBids((prev) => [newBid, ...prev]);
    setMyBids((prev) => [newBid, ...prev]);
    setJobsRevision((v) => v + 1);
    setJobs((prev) =>
      prev.map((j) => (j.id === submission.jobId ? { ...j, proposalsCount: j.proposalsCount + 1 } : j))
    );
    return null;
  };

  const handleToggleShortlist = async (bidId: string) => {
    const bid = bids.find((entry) => entry.id === bidId);
    if (!bid) return;
    const nextStatus = bid.status === "SHORTLISTED" ? "PENDING" : "SHORTLISTED";
    if (!(await updateProposalStatus(bidId, nextStatus))) {
      setProposalNotice("Unable to update the shortlist. Reload the project and try again.");
      return;
    }
    setProposalNotice(null);
    setBids((prev) => prev.map((entry) => (entry.id === bidId ? { ...entry, status: nextStatus } : entry)));
  };

  const handleAcceptBidAndEscrow = async (_job: Job, bid: JobBid) => {
    const result = await acceptProposal(bid.id);
    if (result.contractId) router.push(`/contracts/${result.contractId}`);
    else setProposalNotice(result.error ?? "Unable to award this project.");
  };

  const handleWithdrawBid = async (bidId: string) => {
    if (!(await withdrawProposal(bidId))) {
      setProposalNotice("Only pending or shortlisted proposals can be withdrawn.");
      return;
    }
    setProposalNotice(null);
    setBids((prev) => prev.filter((b) => b.id !== bidId));
    setMyBids((prev) => prev.filter((b) => b.id !== bidId));
    setJobsRevision((v) => v + 1);
  };

  const handleViewJobBids = async (job: Job) => {
    setProposalNotice(null);
    try {
      const fetched = await fetchProposalsForJob(supabase, job.id);
      setBids((prev) => [...fetched, ...prev.filter((b) => b.jobId !== job.id)]);
      setSelectedJobForBids(job);
    } catch {
      setProposalNotice("Could not load this project's proposals. Try again.");
    }
  };

  const en = lang === "en";

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col">
      <Navbar
        onOpenPostJob={() => router.push("/post-job")}
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === "en" ? "bn" : "en"))}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        myBidsCount={myBids.length}
        onOpenMyBids={() => setIsMyBidsOpen(true)}
      />

      <main className="flex-1">
        <div className="mk-container pt-6">
          <nav aria-label="Breadcrumb" className="text-[13px] text-ink-4">
            <Link href="/" className="hover:text-ink">
              {en ? "Home" : "হোম"}
            </Link>
            <span className="mx-2" aria-hidden="true">/</span>
            <span className="text-ink" aria-current="page">
              {en ? "Find Work" : "কাজ খুঁজুন"}
            </span>
          </nav>
        </div>

        <JobFeed
          clientId={clientId}
          freelancerId={freelancerId}
          isVerified={isNidVerified}
          refreshKey={jobsRevision}
          lang={lang}
          selectedCategory={selectedCategory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onResetCategory={() => setSelectedCategory(null)}
          onSelectJobForProposal={(job) => setSelectedBidJob(job)}
          onViewJobBids={handleViewJobBids}
          onSelectJobForEscrow={(job) => {
            setEscrowJob(job);
            setEscrowCustomAmount(undefined);
            setEscrowFreelancerName(undefined);
          }}
          onOpenPostJob={() => router.push("/post-job")}
          myBidsCount={myBids.length}
          onOpenMyBids={() => {
            if (myBidsFailed) {
              setProposalNotice("Could not load your proposals. Click My bids again after the refresh.");
              setMyBidsRetry((v) => v + 1);
            } else {
              setProposalNotice(null);
              setIsMyBidsOpen(true);
            }
          }}
        />
      </main>

      <Footer lang={lang} />

      {proposalNotice && (
        <p role="alert" className="fixed bottom-5 right-5 z-[70] max-w-sm rounded-lg bg-danger-soft px-4 py-3 text-danger shadow">
          {proposalNotice}
        </p>
      )}

      <BidModal
        key={selectedBidJob?.id}
        job={selectedBidJob}
        isOpen={!!selectedBidJob}
        onClose={() => setSelectedBidJob(null)}
        onSubmitBid={handleSubmitBid}
        lang={lang}
      />

      <JobBidsModal
        job={selectedJobForBids}
        bids={bids}
        isOpen={!!selectedJobForBids}
        onClose={() => setSelectedJobForBids(null)}
        onOpenBidModal={(job) => {
          setSelectedJobForBids(null);
          setSelectedBidJob(job);
        }}
        onAcceptBidAndEscrow={handleAcceptBidAndEscrow}
        onToggleShortlist={handleToggleShortlist}
        lang={lang}
      />

      <MyBidsDrawer
        isOpen={isMyBidsOpen}
        onClose={() => setIsMyBidsOpen(false)}
        myBids={myBids}
        jobs={jobs}
        onWithdrawBid={handleWithdrawBid}
        onViewJobBids={handleViewJobBids}
        lang={lang}
      />

      {(clientId || freelancerId) && (
        <EscrowModal
          job={escrowJob}
          contractId={escrowContractId}
          isOpen={!!escrowJob}
          onClose={() => {
            setEscrowJob(null);
            setEscrowContractId(undefined);
            setEscrowCustomAmount(undefined);
            setEscrowFreelancerName(undefined);
          }}
          customAmount={escrowCustomAmount}
          freelancerName={escrowFreelancerName}
          lang={lang}
        />
      )}
    </div>
  );
}

export default function FindWorkPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <FindWorkContent />
    </Suspense>
  );
}

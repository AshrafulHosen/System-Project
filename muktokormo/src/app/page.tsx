"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Navbar from "@/components/Navbar";
import HeroSection from "@/components/HeroSection";
import CategoryGrid from "@/components/CategoryGrid";
import JobFeed from "@/components/JobFeed";
import FreelancerDirectory from "@/components/FreelancerDirectory";
import EscrowTrustBanner from "@/components/EscrowTrustBanner";
import PopularServicesSection from "@/components/home/PopularServicesSection";
import HowItWorksSection from "@/components/home/HowItWorksSection";
import PlatformStatsSection from "@/components/home/PlatformStatsSection";
import WhyMuktokormoSection from "@/components/home/WhyMuktokormoSection";
import TestimonialsSection from "@/components/home/TestimonialsSection";
import TrustStrip from "@/components/home/TrustStrip";
import FeatureTrioSection from "@/components/home/FeatureTrioSection";
import BidModal from "@/components/BidModal";
import JobBidsModal from "@/components/JobBidsModal";
import MyBidsDrawer from "@/components/MyBidsDrawer";
import EscrowModal from "@/components/EscrowModal";
import Footer from "@/components/Footer";
import { createClient } from "@/lib/supabase/client";
import useCurrentUser from "@/lib/hooks/useCurrentUser";
import { countOpenJobs, fetchOpenJobs } from "@/lib/data/jobs";
import {
  acceptProposal,
  fetchMyJobBids,
  fetchProposalsForJob,
  submitProposal,
  updateProposalStatus,
  withdrawProposal,
} from "@/lib/data/proposals";
import { Job, ProposalSubmission, JobBid } from "@/types";
import { ArrowRight, Briefcase, UserPlus } from "lucide-react";

export default function Home() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { freelancerId, clientId, isNidVerified } = useCurrentUser();

  const [lang, setLang] = useState<"en" | "bn">("en");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [openJobsCount, setOpenJobsCount] = useState(0);
  const [proposalNotice, setProposalNotice] = useState<string | null>(null);
  const [jobsRevision, setJobsRevision] = useState(0);
  const [freelancersCount, setFreelancersCount] = useState<number>(0);
  const [bids, setBids] = useState<JobBid[]>([]);
  const [myBids, setMyBids] = useState<JobBid[]>([]);
  const [myBidsFailed, setMyBidsFailed] = useState(false);
  const [myBidsRetry, setMyBidsRetry] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [talentSearchQuery, setTalentSearchQuery] = useState<string>("");

  // Modals & Drawers
  const [selectedBidJob, setSelectedBidJob] = useState<Job | null>(null);
  const [selectedJobForBids, setSelectedJobForBids] = useState<Job | null>(null);
  const [isMyBidsOpen, setIsMyBidsOpen] = useState(false);
  const [escrowJob, setEscrowJob] = useState<Job | null>(null);
  const [escrowContractId, setEscrowContractId] = useState<string | undefined>(
    undefined
  );
  const [escrowCustomAmount, setEscrowCustomAmount] = useState<number | undefined>(
    undefined
  );
  const [escrowFreelancerName, setEscrowFreelancerName] = useState<
    string | undefined
  >(undefined);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const liveJobs = await fetchOpenJobs(supabase);
      if (cancelled) return;
      setJobs(liveJobs);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    if (!freelancerId) return;
    let cancelled = false;
    void fetchMyJobBids(supabase, freelancerId).then((liveBids) => {
      if (cancelled) return;
      setMyBids(liveBids);
      setMyBidsFailed(false);
    }).catch(() => {
      if (!cancelled) setMyBidsFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, freelancerId, myBidsRetry]);

  const handleToggleLang = () => {
    setLang((prev) => (prev === "en" ? "bn" : "en"));
  };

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
    setJobsRevision((value) => value + 1);

    setJobs((prev) =>
      prev.map((j) =>
        j.id === submission.jobId
          ? { ...j, proposalsCount: j.proposalsCount + 1 }
          : j
      )
    );
    return null;
  };

  const handleToggleShortlist = async (bidId: string) => {
    const bid = bids.find((entry) => entry.id === bidId);
    if (!bid) return;
    const nextStatus = bid.status === "SHORTLISTED" ? "PENDING" : "SHORTLISTED";
    if (!await updateProposalStatus(bidId, nextStatus)) {
      setProposalNotice("Unable to update the shortlist. Reload the project and try again.");
      return;
    }
    setProposalNotice(null);
    setBids((prev) => prev.map((entry) => entry.id === bidId ? { ...entry, status: nextStatus } : entry));
  };

  const handleAcceptBidAndEscrow = async (_job: Job, bid: JobBid) => {
    const result = await acceptProposal(bid.id);
    if (result.contractId) router.push(`/contracts/${result.contractId}`);
    else setProposalNotice(result.error ?? "Unable to award this project.");
  };

  const handleWithdrawBid = async (bidId: string) => {
    if (!await withdrawProposal(bidId)) {
      setProposalNotice("Only pending or shortlisted proposals can be withdrawn.");
      return;
    }
    setProposalNotice(null);
    setBids((prev) => prev.filter((bid) => bid.id !== bidId));
    setMyBids((prev) => prev.filter((bid) => bid.id !== bidId));
    setJobsRevision((value) => value + 1);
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

  const handleSelectSkill = (skill: string) => {
    setSearchQuery(skill);
    const jobSection = document.getElementById("jobs-section");
    if (jobSection) {
      jobSection.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleSearchTalent = (query: string) => {
    setTalentSearchQuery(query);
    const talentSection = document.getElementById("freelancers-section");
    if (talentSection) {
      talentSection.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleExploreJobs = () => {
    const jobSection = document.getElementById("jobs-section");
    if (jobSection) {
      jobSection.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleHireDirect = () => {
    router.push("/post-job");
  };

  const handleOpenEscrowDefault = () => {
    setEscrowJob(jobs[0] || null);
    setEscrowContractId(undefined);
    setEscrowCustomAmount(undefined);
    setEscrowFreelancerName(undefined);
  };

  useEffect(() => {
    let alive = true;
    void countOpenJobs(supabase).then((count) => { if (alive) setOpenJobsCount(count); });
    void supabase.from("freelancers").select("id", { count: "exact", head: true }).eq("available", true)
      .then(({ count }) => { if (alive && count !== null) setFreelancersCount(count); });
    return () => { alive = false; };
  }, [supabase]);

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col">
      {/* Navigation Bar */}
      <Navbar
        onOpenPostJob={() => router.push("/post-job")}
        lang={lang}
        onToggleLang={handleToggleLang}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        myBidsCount={myBids.length}
        onOpenMyBids={() => setIsMyBidsOpen(true)}
      />

      <main className="flex-1">
        {/* Hero */}
        <HeroSection
          lang={lang}
          onOpenPostJob={() => router.push("/post-job")}
          onSelectSkill={handleSelectSkill}
          onSearchTalent={handleSearchTalent}
          onExploreJobs={handleExploreJobs}
          liveStats={{
            openJobsCount,
            freelancersCount,
          }}
        />

        {/* Trust & credibility strip */}
        <TrustStrip lang={lang} />

        {/* Specialized Categories */}
        <CategoryGrid
          selectedCategory={selectedCategory}
          onSelectCategory={(cat) => setSelectedCategory(cat)}
          lang={lang}
          jobs={jobs}
          onOpenPostJob={() => router.push("/post-job")}
        />

        {/* Popular Services */}
        <PopularServicesSection
          lang={lang}
          onSelectServiceQuery={handleSelectSkill}
          onOpenPostJob={() => router.push("/post-job")}
        />

        {/* Live Marketplace Job Feed */}
        <JobFeed
          clientId={clientId}
          freelancerId={freelancerId}
          isVerified={isNidVerified}
          refreshKey={jobsRevision}
          lang={lang}
          selectedCategory={selectedCategory}
          searchQuery={searchQuery}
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
              setMyBidsRetry((value) => value + 1);
            } else {
              setProposalNotice(null);
              setIsMyBidsOpen(true);
            }
          }}
        />

        {/* Verified Freelancers Directory */}
        <FreelancerDirectory
          key={talentSearchQuery}
          lang={lang}
          onHireDirect={handleHireDirect}
          externalSearchQuery={talentSearchQuery}
        />

        {/* Feature trio */}
        <FeatureTrioSection lang={lang} onSearchTalent={handleSearchTalent} />

        {/* How MuktoKormo Works */}
        <HowItWorksSection lang={lang} showPageLink />

        {/* Platform Statistics Band (live counts only) */}
        <PlatformStatsSection
          lang={lang}
          openJobsCount={openJobsCount}
          freelancersCount={freelancersCount}
        />

        {/* Escrow Financial Safety */}
        <EscrowTrustBanner
          lang={lang}
          onOpenEscrowTest={handleOpenEscrowDefault}
          isAuthenticated={Boolean(clientId || freelancerId)}
        />

        {/* Why MuktoKormo */}
        <WhyMuktokormoSection lang={lang} />

        {/* Platform commitments */}
        <TestimonialsSection lang={lang} />

        {/* Final Conversion CTA */}
        <section className="bg-white pb-20 sm:pb-24">
          <div className="mk-container">
            <div className="relative overflow-hidden rounded-3xl bg-brand text-white px-6 py-12 sm:px-12 sm:py-16 lg:px-16 lg:py-20">
              <div aria-hidden="true" className="absolute inset-0 mk-hatch-dark opacity-60 [mask-image:linear-gradient(to_left,black,transparent_70%)]" />
              <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-10 items-end">
                <div className="lg:col-span-8">
                  <span className="mk-eyebrow text-white/70">
                    {lang === "en" ? "Built for Bangladesh's digital economy" : "বাংলাদেশের ডিজিটাল অর্থনীতির জন্য নির্মিত"}
                  </span>
                  <h2 className="mk-h2 mt-4 text-white max-w-[18ch]">
                    {lang === "en"
                      ? "Work beautifully. Build confidently."
                      : "সুন্দরভাবে কাজ করুন। আত্মবিশ্বাসের সাথে গড়ুন।"}
                  </h2>
                  <p className="mt-5 text-base text-white/80 leading-relaxed max-w-xl">
                    {lang === "en"
                      ? "Whether you are commissioning software and design sprints or offering specialised skills, MuktoKormo keeps contracts, milestones and settlements structured."
                      : "দক্ষ ফ্রিল্যান্সার নিয়োগ দিন অথবা আপনার দক্ষতা দিয়ে আয় শুরু করুন — সবকিছুই এক প্ল্যাটফর্মে।"}
                  </p>
                </div>
                <div className="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3">
                  <button
                    type="button"
                    onClick={() => router.push("/post-job")}
                    className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-lg bg-white hover:bg-brand-soft text-navy font-medium text-[15px] transition-colors cursor-pointer"
                  >
                    <Briefcase className="w-4 h-4" aria-hidden="true" />
                    {lang === "en" ? "Post a project" : "কাজ পোস্ট করুন"}
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <Link
                    href="/signup"
                    className="inline-flex items-center justify-center gap-2 h-12 px-6 rounded-lg bg-navy/40 hover:bg-navy/60 border border-white/25 text-white font-medium text-[15px] transition-colors"
                  >
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    {lang === "en" ? "Create a free account" : "ফ্রি অ্যাকাউন্ট খুলুন"}
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer lang={lang} />

      {/* Modals & Drawers */}


      {proposalNotice && <p role="alert" className="fixed bottom-5 right-5 z-[70] max-w-sm rounded-lg bg-danger-soft px-4 py-3 text-danger shadow">{proposalNotice}</p>}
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

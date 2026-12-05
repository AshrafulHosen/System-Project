"use client";

import React, { useState } from "react";
import { Job, JobBid, ProposalSubmission, BidMilestone } from "@/types";
import {
  X,
  Send,
  ShieldCheck,
  CheckCircle2,
  Calculator,
  Clock,
  Briefcase,
  Layers,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
  Check,
} from "lucide-react";
import useEscapeKey from "@/lib/hooks/useEscapeKey";
import useCurrentUser from "@/lib/hooks/useCurrentUser";
import { calculateContractFeeBreakdown, roundBdt } from "@/lib/payments/constants";
import ProposalAssistant from "@/components/ai/ProposalAssistant";

interface BidModalProps {
  job: Job | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmitBid: (submission: ProposalSubmission) => Promise<string | null>;
  initialBid?: JobBid;
  lang: "en" | "bn";
}

export default function BidModal({
  job,
  isOpen,
  onClose,
  onSubmitBid,
  initialBid,
  lang,
}: BidModalProps) {
  useEscapeKey(isOpen, onClose);
  // Freelancer identity comes from the signed-in account — never hardcoded.
  const { name: currentUserName } = useCurrentUser();
  const freelancerName = currentUserName || "Freelancer";
  const freelancerTitle = "";
  const [formError, setFormError] = useState<string | null>(null);

  // Bidding Terms (initialized from the selected job; component is keyed by job id)
  const [bidAmount, setBidAmount] = useState<number>(initialBid?.bidAmountBdt ?? (job?.budgetBdt || 25000));
  const [deliveryDays, setDeliveryDays] = useState<number>(initialBid?.deliveryDays ?? (job?.deadlineDays || 10));
  const [biddingType, setBiddingType] = useState<"PROJECT" | "MILESTONES">(initialBid?.biddingType ?? "PROJECT");

  // Milestones
  const [milestones, setMilestones] = useState<BidMilestone[]>(() => {
    if (initialBid?.milestones?.length) return initialBid.milestones;
    const half = Math.round((job?.budgetBdt || 25000) * 0.5);
    const halfDays = Math.max(2, Math.round((job?.deadlineDays || 10) * 0.5));
    return [
      { id: "m-1", title: "Phase 1: Design & Core Infrastructure", amountBdt: half, deliveryDays: halfDays },
      { id: "m-2", title: "Phase 2: Final Testing, Delivery & Deployment", amountBdt: half, deliveryDays: halfDays },
    ];
  });

  const [coverLetter, setCoverLetter] = useState(initialBid?.coverLetter ?? "");
  const [portfolioLink, setPortfolioLink] = useState(initialBid?.portfolioLinks?.join("\n") ?? "");
  const [relevantSkills, setRelevantSkills] = useState(initialBid?.relevantSkills?.join(", ") ?? "");
  const [answers, setAnswers] = useState(initialBid?.screeningAnswers ?? []);
  const [saving, setSaving] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  if (!isOpen || !job) return null;

  // Financial calculations
  const { platformFeeAmount: platformFee, freelancerPayableAmount: netEarnings } = calculateContractFeeBreakdown(bidAmount);

  // Milestone sum check
  const totalMilestonesAmount = milestones.reduce((sum, m) => sum + (m.amountBdt || 0), 0);
  const isMilestoneMismatched = biddingType === "MILESTONES" && roundBdt(totalMilestonesAmount) !== roundBdt(bidAmount);

  // Comparison against client budget
  const budgetDiff = bidAmount - job.budgetBdt;
  const isBelowBudget = budgetDiff < 0;
  const isAboveBudget = budgetDiff > 0;
  const isExactBudget = budgetDiff === 0;

  const handleAddMilestone = () => {
    const newId = `m-${Date.now()}`;
    setMilestones([
      ...milestones,
      { id: newId, title: `Phase ${milestones.length + 1}: Additional Milestone`, amountBdt: 5000, deliveryDays: 3 }
    ]);
  };

  const handleRemoveMilestone = (id: string) => {
    if (milestones.length <= 1) return;
    setMilestones(milestones.filter((m) => m.id !== id));
  };

  const handleUpdateMilestone = (id: string, field: "title" | "amountBdt" | "deliveryDays", value: string | number) => {
    setMilestones(
      milestones.map((m) =>
        m.id !== id
          ? m
          : field === "title"
            ? { ...m, title: String(value) }
            : { ...m, [field]: Number(value) }
      )
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (saving) return;
    if (coverLetter.trim().length < 20) {
      setFormError("Write a cover letter of at least 20 characters.");
      return;
    }
    const links = portfolioLink.split(/\r?\n/).map((link) => link.trim()).filter(Boolean);
    const skills = [...new Set(relevantSkills.split(",").map((skill) => skill.trim()).filter(Boolean))];
    if (links.length > 5 || links.some((link) => !/^https?:\/\/[^\s]+$/i.test(link))) {
      setFormError("Enter up to five HTTP or HTTPS portfolio links, one per line.");
      return;
    }
    if (isMilestoneMismatched) {
      setFormError("Milestone amounts must total your bid.");
      return;
    }

    const submission: ProposalSubmission = {
      jobId: job.id,
      freelancerName,
      freelancerTitle,
      freelancerAvatar: "",
      bidAmountBdt: bidAmount,
      platformFeeBdt: platformFee,
      netEarnedBdt: netEarnings,
      deliveryDays,
      coverLetter: coverLetter.trim(),
      phone: "",
      biddingType,
      milestones: biddingType === "MILESTONES" ? milestones : undefined,
      portfolioLinks: links,
      relevantSkills: skills,
      screeningAnswers: job.screeningQuestions?.map((_, index) => answers[index]?.trim() ?? ""),
    };

    setSaving(true);
    const error = await onSubmitBid(submission);
    setSaving(false);
    if (error) {
      setFormError(error);
      return;
    }
    setIsSuccess(true);
    setTimeout(() => {
      setIsSuccess(false);
      onClose();
    }, 1800);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy-ink/50 backdrop-blur-[2px] p-3 sm:p-4 animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="bg-white border border-line rounded-2xl w-full max-w-2xl overflow-hidden shadow-[var(--mk-shadow-popover)] relative text-ink flex flex-col max-h-[90dvh]"
      >
        
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-line flex items-start justify-between bg-white shrink-0">
          <div className="min-w-0 pr-3">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="px-2.5 py-0.5 rounded-full mk-eyebrow bg-brand-soft text-navy border border-brand/20">
                {lang === "en" ? "Freelancer Bidding Portal" : "ফ্রিল্যান্সার বিডিং পোর্টাল"}
              </span>
              <span className="text-xs text-ink-4">•</span>
              <span className="text-xs font-semibold text-ink-3">
                {job.clientName} ({job.clientLocation})
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-semibold text-ink line-clamp-1">
              {lang === "en" ? job.title : (job.titleBn || job.title)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-lg text-ink-3 hover:text-ink hover:bg-subtle transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content / Form */}
        {isSuccess ? (
          <div className="p-12 text-center space-y-4 my-auto overflow-y-auto">
            <div className="w-16 h-16 rounded-full bg-brand-soft text-brand flex items-center justify-center mx-auto border border-brand/25">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h4 className="text-2xl font-semibold text-ink">
              {lang === "en" ? "Bid Successfully Placed!" : "আপনার বিড সফলভাবে জমা হয়েছে!"}
            </h4>
            <p className="text-sm text-ink-2 max-w-md mx-auto font-mono mk-tabular leading-relaxed">
              {lang === "en"
                ? `Your proposal of ৳${bidAmount.toLocaleString()} BDT has been sent to ${job.clientName}. Track it under My Bids.`
                : `আপনার ৳${bidAmount.toLocaleString()} টাকার প্রস্তাবনা ক্লায়েন্টের কাছে পাঠানো হয়েছে। আমার বিড অংশে এটি দেখতে পাবেন।`}
            </p>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-canvas border border-line text-navy text-xs font-semibold">
              <ShieldCheck className="w-4 h-4 text-brand" />
              <span>{lang === "en" ? "Secured by MuktoKormo BDT Escrow" : "মুক্তকর্ম BDT এসক্রো দ্বারা সুরক্ষিত"}</span>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1">
            
            {/* Job Context & Budget Benchmark */}
            <div className="bg-canvas border border-line rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="mk-eyebrow text-ink-3 block">
                  {lang === "en" ? "Client's Stated Budget" : "ক্লায়েন্টের নির্ধারিত বাজেট"}
                </span>
                <span className="text-xl font-mono mk-tabular font-semibold text-ink tracking-tight">
                  ৳{job.budgetBdt.toLocaleString()} BDT
                </span>
                <span className="text-xs font-mono mk-tabular text-ink-3 block mt-0.5">
                  Est. Delivery: {job.deadlineDays} days • {job.experienceLevel}
                </span>
              </div>

              {/* Real-time Bid Competitiveness Indicator */}
              <div className="text-left sm:text-right">
                <span className="mk-eyebrow text-ink-3 block mb-1">
                  {lang === "en" ? "Bid Competitiveness" : "বিড রেটিং"}
                </span>
                {isBelowBudget && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono mk-tabular font-semibold text-navy bg-brand-soft border border-brand/20 px-2.5 py-1 rounded-lg">
                    <TrendingDown className="w-3.5 h-3.5 text-brand" />
                    ৳{Math.abs(budgetDiff).toLocaleString()} below budget (Competitive)
                  </span>
                )}
                {isExactBudget && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong bg-brand-soft border border-brand-strong/20 px-2.5 py-1 rounded-lg">
                    <Check className="w-3.5 h-3.5" />
                    Exact Match with Client Budget
                  </span>
                )}
                {isAboveBudget && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono mk-tabular font-semibold text-accent bg-accent-soft border border-accent/25 px-2.5 py-1 rounded-lg">
                    <TrendingUp className="w-3.5 h-3.5" />
                    ৳{budgetDiff.toLocaleString()} above budget (Premium)
                  </span>
                )}
              </div>
            </div>

            {/* Bidding Mode Switcher: By Project vs By Milestone */}
            <div>
              <label className="block text-xs font-semibold text-ink-2 mb-2">
                {lang === "en" ? "How do you want to be paid?" : "আপনি কীভাবে পেমেন্ট নিতে চান?"}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setBiddingType("PROJECT")}
                  className={`p-3.5 rounded-lg border-2 text-left transition-all cursor-pointer flex items-start gap-3 ${
                    biddingType === "PROJECT"
                      ? "border-brand bg-brand-soft/65 shadow-2xs"
                      : "border-line bg-white hover:bg-canvas"
                  }`}
                >
                  <Briefcase className={`w-5 h-5 shrink-0 mt-0.5 ${biddingType === "PROJECT" ? "text-brand" : "text-ink-4"}`} />
                  <div>
                    <span className="text-xs font-semibold text-ink block">By Project</span>
                    <span className="text-[11px] text-ink-3">Single escrow release upon 100% completion</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setBiddingType("MILESTONES")}
                  className={`p-3.5 rounded-lg border-2 text-left transition-all cursor-pointer flex items-start gap-3 ${
                    biddingType === "MILESTONES"
                      ? "border-brand bg-brand-soft/65 shadow-2xs"
                      : "border-line bg-white hover:bg-canvas"
                  }`}
                >
                  <Layers className={`w-5 h-5 shrink-0 mt-0.5 ${biddingType === "MILESTONES" ? "text-brand" : "text-ink-4"}`} />
                  <div>
                    <span className="text-xs font-semibold text-ink block">By Milestones</span>
                    <span className="text-[11px] text-ink-3">Split into smaller deliverables & phased payouts</span>
                  </div>
                </button>
              </div>
            </div>

            {/* Bid Amount & Timeline Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-ink-2 mb-1">
                  {lang === "en" ? "Total Bid Amount (৳ BDT)" : "মোট বিড অ্যামাউন্ট (৳ টাকা)"}
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-2.5 text-sm font-mono font-semibold text-ink-3">৳</span>
                  <input
                    type="number"
                    required
                    min={1000}
                    step={500}
                    value={bidAmount}
                    onChange={(e) => setBidAmount(Number(e.target.value))}
                    className="w-full pl-8 pr-3.5 py-2.5 bg-canvas border border-line-strong rounded-lg text-sm font-mono mk-tabular font-semibold text-ink focus:outline-hidden focus:ring-2 focus:ring-brand focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-2 mb-1">
                  {lang === "en" ? "Estimated Delivery Time (Days)" : "প্রজেক্ট ডেলিভারি সময় (দিন)"}
                </label>
                <div className="relative">
                  <Clock className="w-4 h-4 absolute left-3.5 top-3 text-ink-3" />
                  <input
                    type="number"
                    required
                    min={1}
                    max={120}
                    value={deliveryDays}
                    onChange={(e) => setDeliveryDays(Number(e.target.value))}
                    className="w-full pl-10 pr-3.5 py-2.5 bg-canvas border border-line-strong rounded-lg text-sm font-mono mk-tabular font-semibold text-ink focus:outline-hidden focus:ring-2 focus:ring-brand focus:bg-white"
                  />
                </div>
              </div>
            </div>

            {/* Milestone Builder (Visible if By Milestones selected) */}
            {biddingType === "MILESTONES" && (
              <div className="bg-canvas border border-line rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-brand" />
                    Milestone Deliverables Breakdown
                  </span>
                  <span className={`text-[11px] font-mono mk-tabular font-semibold ${isMilestoneMismatched ? "text-accent" : "text-brand"}`}>
                    Sum: ৳{totalMilestonesAmount.toLocaleString()} / ৳{bidAmount.toLocaleString()}
                  </span>
                </div>

                <div className="space-y-2">
                  {milestones.map((m, idx) => (
                    <div key={m.id} className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white p-2.5 rounded-lg border border-line">
                      <span className="text-[11px] font-mono mk-tabular font-semibold text-ink-3 w-6 text-center shrink-0">#{idx + 1}</span>
                      <input
                        type="text"
                        placeholder="Milestone description"
                        value={m.title}
                        onChange={(e) => handleUpdateMilestone(m.id, "title", e.target.value)}
                        className="flex-1 min-w-[160px] text-xs px-2.5 py-1.5 bg-canvas border border-line rounded-lg text-ink focus:outline-hidden focus:ring-1 focus:ring-brand"
                      />
                      <div className="relative w-28 shrink-0">
                        <span className="absolute left-2 top-1.5 text-xs font-mono text-ink-3">৳</span>
                        <input
                          type="number"
                          value={m.amountBdt}
                          onChange={(e) => handleUpdateMilestone(m.id, "amountBdt", Number(e.target.value))}
                          className="w-full pl-5 pr-2 py-1.5 text-xs font-mono mk-tabular font-semibold bg-canvas border border-line rounded-lg text-ink text-right focus:outline-hidden focus:ring-1 focus:ring-brand"
                        />
                      </div>
                      <div className="relative w-20 shrink-0">
                        <input
                          type="number"
                          placeholder="Days"
                          value={m.deliveryDays}
                          onChange={(e) => handleUpdateMilestone(m.id, "deliveryDays", Number(e.target.value))}
                          className="w-full px-2 py-1.5 text-xs font-mono mk-tabular font-semibold bg-canvas border border-line rounded-lg text-ink text-right focus:outline-hidden focus:ring-1 focus:ring-brand"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveMilestone(m.id)}
                        disabled={milestones.length <= 1}
                        className="p-1.5 text-ink-3 hover:text-danger disabled:opacity-30 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleAddMilestone}
                  className="flex items-center gap-1.5 text-xs font-semibold text-brand hover:text-navy cursor-pointer pt-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Another Milestone</span>
                </button>
              </div>
            )}

            {/* Financial Calculator: Platform Fee & Net Payout */}
            <div className="bg-brand-soft border border-brand/20 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-navy">
                <span className="flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-brand" />
                  Net Take-Home Earnings (7% Flat Platform Fee)
                </span>
                <span className="text-[11px] font-semibold text-brand">Bangladesh MFS Direct</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-brand/15 text-center">
                <div className="bg-white p-2.5 rounded-lg border border-brand/15">
                  <span className="text-[10px] text-ink-3 block font-semibold">Your Gross Bid</span>
                  <span className="text-sm font-mono mk-tabular font-semibold text-ink">৳{bidAmount.toLocaleString()}</span>
                </div>
                <div className="bg-white p-2.5 rounded-lg border border-brand/15">
                  <span className="text-[10px] text-ink-3 block font-semibold">Platform Fee (7%)</span>
                  <span className="text-sm font-mono mk-tabular font-semibold text-danger">-৳{platformFee.toLocaleString()}</span>
                </div>
                <div className="bg-navy p-2.5 rounded-lg text-white shadow-2xs">
                  <span className="text-[10px] text-white/75 block font-semibold">You Receive (Net)</span>
                  <span className="text-sm font-mono mk-tabular font-semibold text-white">৳{netEarnings.toLocaleString()}</span>
                </div>
              </div>

            </div>

            {/* Cover letter + AI proposal assistant */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label htmlFor="job-bid-cover" className="text-xs font-semibold text-ink-2">
                  {lang === "en" ? "Cover letter" : "কভার লেটার"}
                </label>
                <span className="text-[11px] text-ink-4 mk-tabular">{coverLetter.trim().length} / 6000</span>
              </div>

              <ProposalAssistant
                jobId={job.id}
                currentDraft={coverLetter}
                onApply={(text) => setCoverLetter(text)}
                lang={lang}
              />

              <textarea
                id="job-bid-cover"
                rows={8}
                required
                maxLength={6000}
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                placeholder="Explain why you are the best fit for this project..."
                className="w-full px-3.5 py-2.5 bg-canvas border border-line-strong rounded-lg text-xs text-ink leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-brand focus:bg-white resize-none"
              />
            </div>

            <label className="block text-xs font-semibold text-ink-2">
              Relevant skills (comma separated)
              <input value={relevantSkills} onChange={(e) => setRelevantSkills(e.target.value)}
                maxLength={850} className="mt-1 w-full rounded-lg border border-line-strong bg-canvas p-2.5 font-normal" />
            </label>
            <label className="block text-xs font-semibold text-ink-2">
              Portfolio links (one per line, up to five)
              <textarea value={portfolioLink} onChange={(e) => setPortfolioLink(e.target.value)}
                rows={2} maxLength={2504} className="mt-1 w-full rounded-lg border border-line-strong bg-canvas p-2.5 font-normal" />
            </label>
            {job.screeningQuestions?.map((question, index) => (
              <label key={index} className="block text-xs font-semibold text-ink-2">
                {question}
                <textarea required maxLength={1000} value={answers[index] ?? ""} rows={2}
                  onChange={(e) => {
                    const updated = [...answers];
                    updated[index] = e.target.value;
                    setAnswers(updated);
                  }}
                  className="mt-1 w-full rounded-lg border border-line-strong bg-canvas p-2.5 font-normal" />
              </label>
            ))}

            {formError && (
              <p role="alert" className="text-[13px] font-medium text-danger-strong">{formError}</p>
            )}

            {/* Action Buttons */}
            <div className="pt-3 border-t border-line flex items-center justify-between">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-ink-3 hover:text-ink cursor-pointer"
              >
                {lang === "en" ? "Cancel" : "বাতিল"}
              </button>

              <button
                type="submit" disabled={saving}
                className="flex items-center gap-2 bg-navy hover:bg-brand text-white font-semibold px-7 py-2.5 rounded-lg shadow-xs transition-all text-xs cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{saving ? "Saving..." : initialBid ? "Save proposal changes" : "Submit Proposal"}</span>
              </button>
            </div>

          </form>
        )}

      </div>
    </div>
  );
}

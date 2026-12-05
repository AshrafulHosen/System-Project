"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isMissingDatabaseFeature } from "@/lib/data/postgrest";
import {
  ArrowRight,
  Check,
  Search,
  X,
  Sparkles,
  ShieldCheck,
  Paperclip,
  Lightbulb,
  Phone,
  Lock,
} from "lucide-react";
import OnboardingShell, { WizardStep } from "@/components/onboarding/OnboardingShell";
import {
  EXAMPLE_JOB_TITLES,
  POPULAR_SKILLS,
  EXPERIENCE_OPTIONS,
} from "@/data/dashboardData";
import { JobCategory } from "@/types";
import { CATEGORIES } from "@/data/mockData";
import type { ProjectRow } from "@/lib/data/mappers";
import BriefGenerator, { type AppliedBrief } from "@/components/ai/BriefGenerator";
import {
  PROJECT_FILE_ACCEPT,
  PROJECT_FILES_MAX_COUNT,
  formatFileSize,
  validateProjectFile,
} from "@/lib/project-files/shared";
import { uploadProjectFile } from "@/lib/project-files/upload";

const STEPS: WizardStep[] = [
  { id: "title", label: "Title", labelBn: "শিরোনাম" },
  { id: "skills", label: "Skills", labelBn: "দক্ষতা" },
  { id: "scope", label: "Scope", labelBn: "স্কোপ" },
  { id: "budget", label: "Budget", labelBn: "বাজেট" },
  { id: "description", label: "Description", labelBn: "বিবরণ" },
];

const DESCRIPTION_HINTS = [
  "Talent are looking for:",
  "Clear expectations about your task or deliverables",
  "The skills required for your work",
  "Good communication",
  "Details about how you or your team like to work",
];

const MAX_DESCRIPTION = 50000;

export default function JobPostWizard({
  initialStep = 0,
  onExit,
  project,
}: {
  initialStep?: number;
  onExit?: () => void;
  project?: ProjectRow;
}) {
  const router = useRouter();
  const [step, setStep] = useState(initialStep);
  const [lang] = useState<"en" | "bn">("en");

  const [title, setTitle] = useState(project?.title ?? "");
  const [category, setCategory] = useState<JobCategory>(CATEGORIES.find((entry) => entry.name === project?.category)?.name ?? CATEGORIES[0].name);
  const [skills, setSkills] = useState<string[]>(project?.skills_required ?? ["Web Development"]);
  const [skillQuery, setSkillQuery] = useState("");
  const [duration, setDuration] = useState(project?.timeline_days ?? 14);
  const [experience, setExperience] = useState(project?.experience_level ?? "Intermediate");
  const [jobType, setJobType] = useState(project?.job_type === "Milestone Based" ? "Milestone Based" : "Fixed Price");
  const [minBudget, setMinBudget] = useState(project?.budget_min ?? project?.budget_bdt ?? 15000);
  const [maxBudget, setMaxBudget] = useState(project?.budget_max ?? project?.budget_bdt ?? 45000);
  const [description, setDescription] = useState(project?.description ?? "");
  const [requirements, setRequirements] = useState(project?.additional_requirements ?? "");
  const [questions, setQuestions] = useState(project?.screening_questions?.join("\n") ?? "");
  const [visibility, setVisibility] = useState(project?.visibility ?? "public");
  const [applicationDeadline, setApplicationDeadline] = useState(project?.application_deadline ?? "");
  const [deliveryDeadline, setDeliveryDeadline] = useState(project?.delivery_deadline ?? "");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadWarning, setUploadWarning] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefNotice, setBriefNotice] = useState<string | null>(null);

  // Maps an approved AI brief onto the existing fields. Budget is only set when the
  // client typed it; nothing is published — the normal steps and Publish button remain.
  const applyBrief = (b: AppliedBrief) => {
    if (b.title) setTitle(b.title.slice(0, 120));
    if (b.description) setDescription(b.description.slice(0, MAX_DESCRIPTION));
    if (b.skills.length) setSkills(b.skills.slice(0, 10));
    const cat = CATEGORIES.find((c) => c.name === b.category);
    if (cat) setCategory(cat.name);
    if (b.budgetText) {
      const nums = (b.budgetText.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n >= 100);
      if (nums.length) {
        setMinBudget(Math.min(...nums));
        setMaxBudget(Math.max(...nums));
      }
    }
    setBriefNotice(
      lang === "bn"
        ? "এআই ব্রিফ ফর্মে যুক্ত হয়েছে। প্রতিটি ধাপ পর্যালোচনা করে নিজে প্রকাশ করুন।"
        : "Brief applied to the form. Review each step — nothing is published until you click Publish."
    );
  };

  const visibleSkills = skillQuery
    ? POPULAR_SKILLS.filter((s) => s.toLowerCase().includes(skillQuery.toLowerCase()))
    : POPULAR_SKILLS;

  const toggleSkill = (skill: string) =>
    setSkills((prev) =>
      prev.includes(skill) ? prev.filter((s) => s !== skill) : [...prev, skill].slice(0, 10)
    );

  const canContinue =
    step === 0
      ? title.trim().length >= 8
      : step === 1
        ? skills.length > 0
        : step === 2
          ? Number.isInteger(duration) && duration >= 1 && duration <= 730
          : step === 3
            ? minBudget > 0 && maxBudget >= minBudget && maxBudget <= 9999999999.99
            : description.trim().length >= 20 && (!applicationDeadline || !deliveryDeadline || applicationDeadline <= deliveryDeadline);

  const handleNext = async (draft = false) => {
    if (isPublishing || !canContinue) return;
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }

    // Final step — publish to Supabase
    setIsPublishing(true);
    setPublishError(null);

    try {
      const supabase = createClient();

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("You must be logged in to save a project.");
      const { data: clientRow } = await supabase.from("clients").select("id").eq("user_id", user.id).maybeSingle();
      if (!clientRow) throw new Error("Complete your client profile before posting.");
      const coreFields = {
        title: title.trim(), description: description.trim(), skills_required: skills,
        category, job_type: jobType, experience_level: experience, timeline_days: duration,
        budget_min: minBudget, budget_max: maxBudget, budget_bdt: maxBudget,
      };
      const marketplaceFields = {
        application_deadline: applicationDeadline || null, delivery_deadline: deliveryDeadline || null,
        additional_requirements: requirements.trim(), visibility,
        screening_questions: questions.split("\n").map((question) => question.trim()).filter(Boolean),
      };
      const projects = supabase.from("projects");
      const save = (payload: typeof coreFields | (typeof coreFields & typeof marketplaceFields)) => (project
        ? projects.update({ ...payload, ...(project.status === "draft" && !draft ? { status: "open" } : {}) })
            .eq("id", project.id).eq("client_id", clientRow.id)
        : projects.insert({ ...payload, client_id: clientRow.id, status: draft ? "draft" : "open" })).select("id").single();
      let { data, error } = await save({ ...coreFields, ...marketplaceFields });
      if (isMissingDatabaseFeature(error)) {
        if (applicationDeadline || deliveryDeadline || marketplaceFields.additional_requirements
          || marketplaceFields.screening_questions.length > 0 || visibility === "unlisted") {
          throw new Error("Deadlines, requirements, screening questions, and unlisted projects require the marketplace database update.");
        }
        ({ data, error } = await save(coreFields));
      }
      if (error || !data) throw new Error(error?.message ?? "The project could not be saved.");
      const projectId = data.id as string;
      const failed: string[] = [];
      if (projectId && attachments.length) {
        for (let i = 0; i < attachments.length; i++) {
          const file = attachments[i];
          try {
            await uploadProjectFile(projectId, file, (pct) =>
              setUploadStatus(`Uploading ${file.name} (${i + 1}/${attachments.length}) · ${pct}%`)
            );
          } catch {
            failed.push(file.name);
          }
        }
        setUploadStatus(null);
      }

      setUploadWarning(
        failed.length
          ? `Your project was saved, but ${failed.length} file(s) could not be uploaded (${failed.join(", ")}). You can add them from the job page.`
          : null
      );
      setIsSuccess(true);
      setTimeout(
        () => router.push(failed.length && projectId ? `/jobs/${projectId}` : "/dashboard/client"),
        failed.length ? 4500 : 1800
      );
    } catch (err: unknown) {
      console.error("[JobPost] publish failed:", err);
      setPublishError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setIsPublishing(false);
    }
  };

  if (isSuccess) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-line rounded-xl shadow-xl p-10 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-brand-soft text-brand flex items-center justify-center mx-auto border border-brand/25">
            <Check className="w-9 h-9" />
          </div>
          <h2 className="text-2xl font-semibold text-ink">Project saved</h2>
          <p className="text-xs text-ink-3 leading-relaxed">
            You can view and manage the project in your client dashboard.
          </p>
          {uploadWarning && (
            <p className="text-[12px] text-accent-strong bg-accent-soft border border-accent/25 rounded-lg p-3 text-left">
              {uploadWarning}
            </p>
          )}
          <p className="text-[11px] text-brand font-semibold pt-1">
            {uploadWarning ? "Opening your job page..." : "Redirecting to your client dashboard..."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <OnboardingShell
      eyebrow={lang === "bn" ? `জব পোস্ট ${step + 1}/${STEPS.length}` : `Job post ${step + 1}/${STEPS.length}`}
      title={lang === "bn" ? STEPS[step].labelBn : STEPS[step].label}
      subtitle={
        step === 0
          ? "This helps your job post stand out to the right candidates."
          : step === 1
            ? "For the best results, add 3-5 skills"
            : step === 2
              ? "Consider the size of your project and the time it will take."
              : step === 3
                ? "Freelancers respond more often to job posts with budgets."
                : "Describe what you need in detail so talent can send accurate proposals."
      }
      steps={STEPS}
      currentIndex={step}
      onBack={onExit ? () => (step === 0 ? onExit() : setStep(step - 1)) : () => setStep(step - 1)}
      backLabel={step === 0 ? "Exit" : "Back"}
      headerRight={
        <span className="hidden sm:flex items-center gap-1.5 text-accent font-semibold">
          <Phone className="w-3.5 h-3.5" />
          Phone verification required to publish
        </span>
      }
      width="lg"
      footer={
        <>
          <button
            type="button"
            onClick={() => (step === 0 && onExit ? onExit() : setStep(step - 1))}
            className="text-xs font-semibold text-ink-3 hover:text-ink transition-colors cursor-pointer"
          >
            Back
          </button>

          {publishError && (
            <p className="flex-1 text-center text-[11px] font-semibold text-danger px-2">
              {publishError}
            </p>
          )}

          <button
            type="button"
            onClick={() => void handleNext()}
            disabled={!canContinue || isPublishing}
            className="flex items-center gap-2 px-6 py-2.5 rounded-lg bg-navy hover:bg-brand disabled:opacity-40 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer"
          >
            {step < STEPS.length - 1
              ? `Next: ${STEPS[step + 1].label}`
              : isPublishing
                ? "Publishing..."
                : project && project.status !== "draft" ? "Save changes" : "Create job post"}
            {step < STEPS.length - 1 ? (
              <ArrowRight className="w-3.5 h-3.5" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Phone verification notice */}
        <div className="flex items-start gap-2.5 bg-accent-soft border border-accent/25 rounded-lg p-3">
          <ShieldCheck className="w-4 h-4 text-accent shrink-0 mt-0.5" />
          <p className="text-[11px] text-accent leading-relaxed font-medium">
            {lang === "bn"
              ? "আপনার জব পোস্টটি প্রকাশ করতে ফোন নম্বর যাচাই করতে হবে।"
              : "Just a reminder to publish your job post, you'll need to verify your phone number."}
          </p>
        </div>

        {/* STEP 1: TITLE */}
        {step === 0 && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <button
              type="button"
              onClick={() => setBriefOpen(true)}
              className="w-full flex items-center justify-between gap-3 rounded-lg border border-brand-border bg-brand-soft/50 hover:bg-brand-soft px-4 py-3 text-left transition-colors cursor-pointer"
            >
              <span>
                <span className="block text-[13.5px] font-semibold text-brand-strong">
                  {lang === "bn" ? "এআই দিয়ে প্রজেক্ট ব্রিফ তৈরি করুন" : "Create project brief with AI"}
                </span>
                <span className="block text-[12px] text-ink-3 mt-0.5">
                  {lang === "bn" ? "সংক্ষেপে ধারণা লিখুন — এআই একটি সম্পাদনাযোগ্য ব্রিফ তৈরি করবে।" : "Describe your idea in a sentence or two — get an editable, structured brief."}
                </span>
              </span>
              <span className="text-brand-strong text-lg" aria-hidden="true">→</span>
            </button>
            {briefNotice && (
              <p role="status" className="text-[12.5px] text-success bg-success-soft border border-success-border rounded-lg px-3 py-2">{briefNotice}</p>
            )}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-ink">
                {lang === "bn" ? "একটি আকর্ষণীয় শিরোনাম দিয়ে শুরু করুন।" : "Let's start with a strong title."}
              </label>
              <p className="text-[11px] text-ink-3 leading-relaxed">
                {lang === "bn" ? "এটি প্রার্থীরা সবার আগে দেখতে পাবে, তাই সঠিকভাবে লিখুন!" : "It's the first thing candidates will see, so make it count!"}
              </p>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={lang === "bn" ? "আপনার কাজের জন্য একটি শিরোনাম লিখুন" : "Write a title for your job post"}
                className="w-full px-3.5 py-3 bg-canvas border border-line-strong rounded-lg text-sm font-semibold text-ink placeholder-ink-4 focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
              />
              <div className="flex items-center justify-between">
                <span
                  className={`text-[10px] font-medium ${title.length > 0 && title.length < 8 ? "text-accent" : "text-ink-4"}`}
                >
                  {title.length < 8 ? "At least 8 characters" : "Good title"}
                </span>
                <span className="text-[10px] font-mono mk-tabular text-ink-4">{title.length}/120</span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="block mk-eyebrow text-ink-3">
                Category
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => setCategory(c.name)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                      category === c.name
                        ? "bg-navy border-navy text-white"
                        : "bg-white border-line-strong text-ink-2 hover:border-brand/40 hover:bg-canvas"
                    }`}
                  >
                    {lang === "bn" ? c.nameBn : c.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-accent" />
                <span className="mk-eyebrow text-ink-3">
                  Example titles
                </span>
              </div>
              {EXAMPLE_JOB_TITLES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTitle(t)}
                  className="w-full text-left px-3.5 py-2.5 rounded-lg bg-canvas hover:bg-brand-soft border border-line hover:border-brand/30 text-[11px] text-ink-2 hover:text-navy transition-all cursor-pointer"
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STEP 2: SKILLS */}
        {step === 1 && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="relative">
              <Search className="w-4 h-4 text-ink-4 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                placeholder={lang === "bn" ? "দক্ষতা খুঁজুন বা নিজে যোগ করুন" : "Search skills or add your own"}
                className="w-full pl-10 pr-3.5 py-2.5 bg-canvas border border-line-strong rounded-lg text-xs font-semibold text-ink placeholder-ink-4 focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
              />
            </div>

            {skills.length > 0 && (
              <div className="rounded-xl border border-brand/20 bg-brand-soft p-3.5">
                <span className="block mk-eyebrow text-navy mb-2.5 font-mono mk-tabular">
                  Selected skills ({skills.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {skills.map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-brand/25 text-[11px] font-semibold text-navy"
                    >
                      {s}
                      <button
                        type="button"
                        onClick={() => toggleSkill(s)}
                        className="text-brand hover:text-navy cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="block mk-eyebrow text-ink-3">
                Popular skills for {category}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {visibleSkills.map((s) => {
                  const isSelected = skills.includes(s);
                  return (
                    <button
                      key={s}
                      type="button"
                      onClick={() => toggleSkill(s)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-navy border-navy text-white"
                          : "bg-white border-line-strong text-ink-2 hover:border-brand/40 hover:bg-canvas"
                      }`}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: SCOPE */}
        {step === 2 && (
          <div className="space-y-5 animate-in fade-in duration-200">
            <label className="block space-y-2 text-xs font-semibold">
              Estimated duration in days
              <input type="number" min={1} max={730} value={duration} onChange={(e) => setDuration(Number(e.target.value))}
                className="block w-full p-2.5 rounded-lg border border-line" />
            </label>

            <div className="space-y-2.5">
              <label className="block text-xs font-semibold text-ink">
                What level of experience will it need?
              </label>
              <p className="text-[11px] text-ink-3 leading-relaxed">
                {lang === "bn" ? "এটি কোনো প্রস্তাবকে সীমাবদ্ধ করবে না, তবে আপনার বাজেটের সাথে দক্ষতা মেলাতে সাহায্য করে।" : "This won't restrict any proposals, but helps match expertise to your budget."}
              </p>
              <div className="space-y-2">
                {EXPERIENCE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setExperience(opt.value)}
                    className={`w-full flex items-start gap-2.5 px-3.5 py-3 rounded-lg border-2 text-left transition-all cursor-pointer ${
                      experience === opt.value
                        ? "border-brand bg-brand-soft"
                        : "border-line bg-white hover:border-line-strong"
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                        experience === opt.value
                          ? "border-brand bg-brand"
                          : "border-ink-4"
                      }`}
                    >
                      {experience === opt.value && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span
                        className={`block text-xs font-semibold ${
                          experience === opt.value ? "text-navy" : "text-ink"
                        }`}
                      >
                        {lang === "bn" ? opt.labelBn : opt.label}
                      </span>
                      <span className="block text-[11px] text-ink-3 mt-0.5">
                        {lang === "bn" ? opt.hintBn : opt.hint}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

          </div>
        )}

        {/* STEP 4: BUDGET */}
        {step === 3 && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <label className="block space-y-2 text-xs font-semibold">
              Payment structure
              <select value={jobType} onChange={(e) => setJobType(e.target.value === "Milestone Based" ? "Milestone Based" : "Fixed Price")}
                className="block w-full p-2.5 rounded-lg border border-line">
                <option>Fixed Price</option><option>Milestone Based</option>
              </select>
            </label>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-ink">{lang === "bn" ? "শুরু" : "From"}</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-ink-3">
                        ৳
                      </span>
                      <input
                        type="number"
                        step={1000}
                        min={0}
                        value={minBudget}
                        onChange={(e) => setMinBudget(Number(e.target.value))}
                        className="w-full pl-7 pr-3 py-2.5 bg-canvas border border-line-strong rounded-lg text-sm font-mono mk-tabular font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-ink">{lang === "bn" ? "সর্বোচ্চ" : "To"}</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono font-semibold text-ink-3">
                        ৳
                      </span>
                      <input
                        type="number"
                        step={1000}
                        min={0}
                        value={maxBudget}
                        onChange={(e) => setMaxBudget(Number(e.target.value))}
                        className="w-full pl-7 pr-3 py-2.5 bg-canvas border border-line-strong rounded-lg text-sm font-mono mk-tabular font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
                      />
                    </div>
                  </div>
                </div>

              </div>

            <div className="flex items-start gap-2.5 bg-brand-soft border border-brand/20 rounded-lg p-3">
              <Lock className="w-4 h-4 text-brand shrink-0 mt-0.5" />
              <p className="text-[11px] text-navy leading-relaxed font-medium">
                MuktoKormo BDT Escrow: funds are held securely in Taka and released only when you
                approve each milestone.
              </p>
            </div>
          </div>
        )}

        {/* STEP 5: DESCRIPTION */}
        {step === 4 && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-ink">
                Start the conversation.
              </span>
              <ul className="space-y-1">
                {DESCRIPTION_HINTS.map((h) => (
                  <li key={h} className="flex items-start gap-1.5 text-[11px] text-ink-3">
                    <Check className="w-3 h-3 text-brand shrink-0 mt-0.5" />
                    {h}
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-ink">
                Already have a description? Paste it here!
              </label>
              <textarea
                rows={8}
                value={description}
                onChange={(e) => setDescription(e.target.value.slice(0, MAX_DESCRIPTION))}
                placeholder="Describe what you need"
                className="w-full px-3.5 py-3 bg-canvas border border-line-strong rounded-lg text-xs text-ink placeholder-ink-4 focus:outline-none focus:ring-2 focus:ring-brand focus:bg-white"
              />
              <div className="flex items-center justify-between">
                <span
                  className={`text-[10px] font-medium ${
                    description.length > 0 && description.length < 20
                      ? "text-accent"
                      : "text-ink-4"
                  }`}
                >
                  {description.length < 20
                    ? "At least 20 characters"
                    : `${(MAX_DESCRIPTION - description.length).toLocaleString()} characters left`}
                </span>
                <span className="text-[10px] font-mono mk-tabular text-ink-4">
                  {description.length.toLocaleString()}/{MAX_DESCRIPTION.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold">Application deadline
                <input type="date" value={applicationDeadline} onChange={(e) => setApplicationDeadline(e.target.value)} className="block w-full p-2 border border-line rounded" />
              </label>
              <label className="block text-xs font-semibold">Delivery deadline
                <input type="date" value={deliveryDeadline} min={applicationDeadline || undefined} onChange={(e) => setDeliveryDeadline(e.target.value)} className="block w-full p-2 border border-line rounded" />
              </label>
            </div>
            <label className="block text-xs font-semibold">Listing visibility
              <select value={visibility} onChange={(e) => setVisibility(e.target.value === "unlisted" ? "unlisted" : "public")} className="block w-full p-2 border border-line rounded">
                <option value="public">Public marketplace</option><option value="unlisted">Unlisted link</option>
              </select>
            </label>
            <label className="block text-xs font-semibold">Additional requirements
              <textarea rows={3} maxLength={4000} value={requirements} onChange={(e) => setRequirements(e.target.value)} className="block w-full p-2 border border-line rounded" />
            </label>
            <label className="block text-xs font-semibold">Screening questions (up to five, one per line)
              <textarea rows={3} maxLength={1254} value={questions} onChange={(e) => setQuestions(e.target.value)}
                className="block w-full p-2 border border-line rounded" />
            </label>
            {(!project || project.status === "draft") && <button type="button" disabled={isPublishing || !canContinue}
              onClick={() => void handleNext(true)} className="px-3 py-2 border border-line rounded disabled:opacity-40">Save draft</button>}

            <div className="space-y-2">
              <input
                type="file"
                id="job-attachment"
                className="hidden"
                multiple
                accept={PROJECT_FILE_ACCEPT}
                disabled={isPublishing}
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (!picked.length) return;
                  const problem = picked.map(validateProjectFile).find(Boolean);
                  if (problem) return setAttachmentError(problem);
                  if (attachments.length + picked.length > PROJECT_FILES_MAX_COUNT) {
                    return setAttachmentError(`You can attach up to ${PROJECT_FILES_MAX_COUNT} files.`);
                  }
                  setAttachmentError(null);
                  setAttachments((prev) => [...prev, ...picked]);
                }}
              />
              <label
                htmlFor="job-attachment"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line-strong bg-canvas hover:bg-brand-soft hover:border-brand/30 text-xs font-semibold text-ink-2 hover:text-navy transition-all cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5 text-ink-3" />
                {attachments.length ? "Attach more files" : "Attach files"}
              </label>
              {attachments.length > 0 && (
                <ul className="space-y-1">
                  {attachments.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 rounded-md border border-line bg-white px-3 py-1.5">
                      <span className="text-[12px] text-ink-2 truncate min-w-0">
                        {f.name} <span className="text-ink-4 font-mono mk-tabular">· {formatFileSize(f.size)}</span>
                      </span>
                      <button
                        type="button"
                        disabled={isPublishing}
                        onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}
                        className="text-ink-4 hover:text-danger-strong cursor-pointer shrink-0"
                        aria-label={`Remove ${f.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[10px] text-ink-4">
                Private — shared only with the freelancer you hire. PDF, Office, TXT, CSV, images or ZIP · up to 20 MB each · max {PROJECT_FILES_MAX_COUNT}.
              </p>
              {attachmentError && (
                <p className="text-[11px] font-medium text-danger-strong" role="alert">
                  {attachmentError}
                </p>
              )}
              {uploadStatus && (
                <p className="text-[11px] text-brand font-medium" role="status">
                  {uploadStatus}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
      <BriefGenerator isOpen={briefOpen} onClose={() => setBriefOpen(false)} onApply={applyBrief} lang={lang} />
    </OnboardingShell>
  );
}

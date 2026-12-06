"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  FlaskConical,
  ListChecks,
  Play,
  RefreshCw,
  ShieldAlert,
  Upload,
} from "lucide-react";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  StatusPill,
  Table,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui";
import { StatCard } from "@/components/dashboard/Primitives";
import type {
  BenchmarkModelKey,
  BenchmarkModelMetrics,
  BenchmarkReport,
} from "@/lib/reviews/fraud-detection/benchmark";

type Lang = "en" | "bn";
type Source = "measured" | "demo" | "manual";

type FetchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "invalid"; error: string }
  | { kind: "error"; error: string }
  | { kind: "ready"; report: BenchmarkReport };

const MODEL_META: {
  key: BenchmarkModelKey;
  label: string;
  labelBn: string;
  shortLabel: string;
  shortLabelBn: string;
  barClass: string;
  dotClass: string;
}[] = [
  {
    key: "fuzzy_logic",
    label: "Fuzzy logic (Mamdani HFIS)",
    labelBn: "ফাজি লজিক (Mamdani HFIS)",
    shortLabel: "Fuzzy logic",
    shortLabelBn: "ফাজি লজিক",
    barClass: "bg-brand",
    dotClass: "bg-brand",
  },
  {
    key: "logistic_regression",
    label: "Logistic regression",
    labelBn: "লজিস্টিক রিগ্রেশন",
    shortLabel: "Logistic reg.",
    shortLabelBn: "লজিস্টিক রিগ.",
    barClass: "bg-navy",
    dotClass: "bg-navy",
  },
  {
    key: "xgboost",
    label: "XGBoost",
    labelBn: "এক্সজিবুস্ট (XGBoost)",
    shortLabel: "XGBoost",
    shortLabelBn: "XGBoost",
    barClass: "bg-accent-bright",
    dotClass: "bg-accent-bright",
  },
];

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

const fmtPct = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;

export default function AdminFraudBenchmarkPanel({
  lang = "en",
}: {
  lang?: Lang;
}) {
  const en = lang === "en";
  const [source, setSource] = useState<Source>("measured");
  const [state, setState] = useState<FetchState>({ kind: "loading" });
  const [manualCsv, setManualCsv] = useState("");
  const [manualBudget, setManualBudget] = useState("100");
  const [manualMode, setManualMode] = useState<"signals" | "text_only" | null>(null);
  const [manualRunning, setManualRunning] = useState(false);

  const load = useCallback(async (targetSource: Source) => {
    if (targetSource === "manual") {
      setState({ kind: "idle" });
      return;
    }
    setState({ kind: "loading" });
    try {
      const res = await fetch(
        `/api/admin/reviews/fraud/benchmark?source=${targetSource}`,
        { cache: "no-store" }
      );
      const json = await res.json().catch(() => null);
      if (res.status === 422 || json?.status === "invalid") {
        setState({
          kind: "invalid",
          error:
            json?.error ||
            (en
              ? "The stored benchmark report failed schema validation."
              : "সংরক্ষিত বেঞ্চমার্ক রিপোর্টটি যাচাইয়ে উত্তীর্ণ হয়নি।"),
        });
        return;
      }
      if (!res.ok || !json?.ok) {
        setState({
          kind: "error",
          error:
            json?.error ||
            (en
              ? "Failed to load the benchmark report."
              : "বেঞ্চমার্ক রিপোর্ট লোড করা যায়নি।"),
        });
        return;
      }
      if (json.status === "missing" || !json.report) {
        setState({ kind: "missing" });
        return;
      }
      setState({ kind: "ready", report: json.report as BenchmarkReport });
    } catch {
      setState({
        kind: "error",
        error: en
          ? "Network error while loading the benchmark report."
          : "বেঞ্চমার্ক রিপোর্ট লোড করার সময় নেটওয়ার্ক ত্রুটি হয়েছে।",
      });
    }
  }, [en]);

  useEffect(() => {
    void Promise.resolve().then(() => load(source));
  }, [load, source]);

  const switchSource = (next: Source) => {
    setSource(next);
  };

  async function runManual() {
    if (!manualCsv.trim()) {
      setState({
        kind: "invalid",
        error: en
          ? "Paste CSV rows or upload a .csv file first."
          : "প্রথমে CSV ডেটা পেস্ট করুন বা ফাইল আপলোড করুন।",
      });
      return;
    }
    setManualRunning(true);
    setState({ kind: "loading" });
    try {
      const budgetNum = manualBudget.trim() ? Number(manualBudget.trim()) : undefined;
      const res = await fetch("/api/admin/reviews/fraud/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: manualCsv, budget: budgetNum }),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 422 || json?.status === "invalid") {
        setState({
          kind: "invalid",
          error:
            json?.error ||
            (en
              ? "The manual CSV dataset failed validation."
              : "ম্যানুয়াল CSV ডেটাসেট যাচাইয়ে উত্তীর্ণ হয়নি।"),
        });
        return;
      }
      if (!res.ok || !json?.ok || !json?.report) {
        setState({
          kind: "error",
          error:
            json?.error ||
            (en
              ? "Failed to evaluate manual dataset."
              : "ম্যানুয়াল ডেটাসেট মূল্যায়ন করা যায়নি।"),
        });
        return;
      }
      setManualMode(json.mode ?? null);
      setState({ kind: "ready", report: json.report as BenchmarkReport });
    } catch {
      setState({
        kind: "error",
        error: en
          ? "Network error while evaluating manual dataset."
          : "ম্যানুয়াল ডেটাসেট মূল্যায়নের সময় নেটওয়ার্ক ত্রুটি হয়েছে।",
      });
    } finally {
      setManualRunning(false);
    }
  }

  function handleCsvFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setManualCsv(reader.result);
      }
    };
    reader.readAsText(file);
  }

  return (
    <section
      aria-labelledby="fraud-benchmark-heading"
      className="space-y-4"
    >
      <Card padding="md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="fraud-benchmark-heading"
                className="text-[16px] sm:text-[17px] font-semibold tracking-[-0.02em] text-ink"
              >
                {en
                  ? "Fraud Detection Benchmark"
                  : "জালিয়াতি শনাক্তকরণ বেঞ্চমার্ক"}
              </h3>
              {state.kind === "ready" &&
                state.report.dataset_type === "synthetic_demo" && (
                  <StatusPill
                    label={en ? "Demo data" : "ডেমো ডেটা"}
                    tone="amber"
                  />
                )}
              {state.kind === "ready" &&
                state.report.dataset_type === "measured" && (
                  <StatusPill
                    label={en ? "Measured cohort" : "পরিমাপকৃত কোহর্ট"}
                    tone="emerald"
                  />
                )}
              {state.kind === "ready" &&
                state.report.dataset_type === "manual" && (
                  <StatusPill
                    label={en ? "Manual input" : "ম্যানুয়াল ইনপুট"}
                    tone="sky"
                  />
                )}
              {state.kind === "ready" && state.report.is_partial && (
                <StatusPill
                  label={en ? "Partial run (XGBoost skipped)" : "আংশিক রান"}
                  tone="slate"
                />
              )}
            </div>
            <p className="text-[13px] text-ink-3 mt-1 leading-relaxed">
              {en
                ? "Compares how many verified fraudulent reviews fuzzy logic, logistic regression, and XGBoost catch under the same manual review budget K (the number of highest-ranked reviews an admin can inspect)."
                : "একই ম্যানুয়াল রিভিউ বাজেট K-এর অধীনে ফাজি লজিক, লজিস্টিক রিগ্রেশন এবং XGBoost কতগুলো যাচাইকৃত জাল রিভিউ ধরতে পারে তার তুলনা।"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label={en ? "Benchmark report source" : "রিপোর্টের উৎস"}
              className="inline-flex rounded-lg border border-line-strong bg-subtle p-0.5"
            >
              <button
                type="button"
                onClick={() => switchSource("measured")}
                className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                  source === "measured"
                    ? "bg-white text-ink shadow-xs"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                {en ? "Measured" : "পরিমাপকৃত"}
              </button>
              <button
                type="button"
                onClick={() => switchSource("demo")}
                className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                  source === "demo"
                    ? "bg-white text-ink shadow-xs"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                {en ? "Demo data" : "ডেমো ডেটা"}
              </button>
              <button
                type="button"
                onClick={() => switchSource("manual")}
                className={`px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors ${
                  source === "manual"
                    ? "bg-white text-ink shadow-xs"
                    : "text-ink-3 hover:text-ink"
                }`}
              >
                {en ? "Manual input" : "ম্যানুয়াল ইনপুট"}
              </button>
            </div>
            {source !== "manual" && (
              <Button
                size="sm"
                variant="ghost"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={() => void load(source)}
              >
                {en ? "Refresh" : "রিফ্রেশ"}
              </Button>
            )}
          </div>
        </div>

        {source === "manual" && (
          <div className="pt-5 space-y-3 border-b border-line pb-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-[12.5px] text-ink-2">
                {en
                  ? "Paste CSV rows or upload a .csv file. Supports both 12-column signal CSVs and 6-column text CSVs (review_id, group_id, review_created_at, split, label, review_text)."
                  : "CSV ডেটা পেস্ট করুন বা .csv ফাইল আপলোড করুন। ১২-কলাম সিগন্যাল এবং ৬-কলাম টেক্সট CSV উভয়ই সমর্থিত।"}
              </p>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line-strong bg-white text-[12px] font-medium text-ink hover:bg-subtle cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>{en ? "Upload .csv" : ".csv আপলোড"}</span>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={handleCsvFile}
                />
              </label>
            </div>

            <textarea
              rows={6}
              value={manualCsv}
              onChange={(e) => setManualCsv(e.target.value)}
              placeholder="review_id,group_id,review_created_at,split,label,review_text&#10;syn-review-00001,syn-group-0001,2025-01-01T00:00:00.000Z,train,0,&quot;...&quot;"
              aria-label={en ? "Manual cohort CSV input" : "ম্যানুয়াল কোহর্ট CSV ইনপুট"}
              className="w-full rounded-lg border border-line-strong bg-canvas px-3 py-2 font-mono text-[12px] text-ink focus:outline-none focus:border-brand focus:ring-4 focus:ring-brand/12"
            />

            <div className="flex flex-wrap items-end justify-between gap-3">
              <label className="text-[12px] font-medium text-ink-2">
                {en ? "Review budget (K)" : "রিভিউ বাজেট (K)"}
                <input
                  type="number"
                  min={1}
                  value={manualBudget}
                  onChange={(e) => setManualBudget(e.target.value)}
                  className="mt-1 block w-28 h-9 px-2.5 rounded-lg border border-line-strong bg-white font-mono text-[12.5px] text-ink"
                />
              </label>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={manualRunning || !manualCsv}
                  onClick={() => {
                    setManualCsv("");
                    setManualMode(null);
                    setState({ kind: "idle" });
                  }}
                >
                  {en ? "Clear" : "মুছুন"}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={manualRunning}
                  leftIcon={<Play className="w-3.5 h-3.5" />}
                  onClick={() => void runManual()}
                >
                  {en ? "Run benchmark" : "বেঞ্চমার্ক চালান"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {state.kind === "loading" && (
          <div
            className="py-10 space-y-4 animate-pulse"
            aria-busy="true"
            aria-label={en ? "Loading benchmark report" : "বেঞ্চমার্ক লোড হচ্ছে"}
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="h-24 rounded-xl bg-subtle" />
              <div className="h-24 rounded-xl bg-subtle" />
              <div className="h-24 rounded-xl bg-subtle" />
              <div className="h-24 rounded-xl bg-subtle" />
            </div>
            <div className="h-44 rounded-xl bg-subtle" />
          </div>
        )}

        {state.kind === "missing" && (
          <div className="pt-5">
            <EmptyState
              icon={<BarChart3 className="w-6 h-6" />}
              title={
                en
                  ? "No measured benchmark report available"
                  : "কোনো পরিমাপকৃত বেঞ্চমার্ক রিপোর্ট পাওয়া যায়নি"
              }
              description={
                en
                  ? "Run muktokormo_fraud_benchmark.py offline on an independently adjudicated cohort CSV (with pseudonymous IDs, grouped contract pairs, earlier training reviews, and both flagged and unflagged held-out reviews) and save the validated JSON to server storage."
                  : "একটি স্বাধীনভাবে যাচাইকৃত কোহর্ট CSV-তে অফলাইনে muktokormo_fraud_benchmark.py চালিয়ে ফলাফল সার্ভারে সংরক্ষণ করুন।"
              }
              action={
                source === "measured" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<FlaskConical className="w-3.5 h-3.5" />}
                    onClick={() => switchSource("demo")}
                  >
                    {en ? "View synthetic demo data" : "সিন্থেটিক ডেমো দেখুন"}
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}

        {(state.kind === "invalid" || state.kind === "error") && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-danger-border bg-danger-soft p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-danger-strong shrink-0 mt-0.5" />
              <div>
                <p className="text-[13.5px] font-semibold text-danger-strong">
                  {state.kind === "invalid"
                    ? en
                      ? "Invalid benchmark report"
                      : "অবৈধ বেঞ্চমার্ক রিপোর্ট"
                    : en
                      ? "Unable to load benchmark report"
                      : "বেঞ্চমার্ক রিপোর্ট লোড করা যায়নি"}
                </p>
                <p className="text-[12.5px] text-ink-2 mt-0.5">{state.error}</p>
              </div>
            </div>
            {source === "measured" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => switchSource("demo")}
              >
                {en ? "Load demo data" : "ডেমো ডেটা লোড করুন"}
              </Button>
            )}
          </div>
        )}

        {state.kind === "ready" && (
          <BenchmarkResults
            report={state.report}
            lang={lang}
            manualMode={manualMode}
          />
        )}
      </Card>
    </section>
  );
}

function BenchmarkResults({
  report,
  lang,
  manualMode,
}: {
  report: BenchmarkReport;
  lang: Lang;
  manualMode?: "signals" | "text_only" | null;
}) {
  const en = lang === "en";
  const maxFraudScale = Math.max(1, report.held_out_fraud);

  return (
    <div className="pt-5 space-y-6">
      {/* Report metadata + cohort context strip */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-line bg-canvas px-4 py-2.5 text-[12px] text-ink-2">
        <span>
          <strong className="font-semibold text-ink">
            {en ? "Dataset:" : "ডেটাসেট:"}
          </strong>{" "}
          {report.dataset_type === "synthetic_demo"
            ? en
              ? "Demo data (synthetic cohort)"
              : "ডেমো ডেটা (সিন্থেটিক কোহর্ট)"
            : report.dataset_type === "manual"
              ? en
                ? `Manual input (${manualMode === "text_only" ? "text-derived features" : "signal CSV"})`
                : "ম্যানুয়াল ইনপুট"
              : en
                ? "Measured held-out cohort"
                : "পরিমাপকৃত হেল্ড-আউট কোহর্ট"}
        </span>
        <span>
          <strong className="font-semibold text-ink">
            {en ? "Report date:" : "রিপোর্টের তারিখ:"}
          </strong>{" "}
          {fmtDate(report.run_at)}
        </span>
        {report.engine_version && (
          <span>
            <strong className="font-semibold text-ink">
              {en ? "Engine:" : "ইঞ্জিন:"}
            </strong>{" "}
            <span className="font-mono">{report.engine_version}</span>
          </span>
        )}
        <span>
          <strong className="font-semibold text-ink">
            {en ? "Models:" : "মডেল:"}
          </strong>{" "}
          {report.all_models_ran
            ? en
              ? "All 3 models evaluated"
              : "সব ৩টি মডেল মূল্যায়িত"
            : en
              ? "Partial (2 of 3 models; XGBoost unavailable)"
              : "আংশিক (৩টির মধ্যে ২টি মডেল)"}
        </span>
      </div>

      {/* 4 Summary StatCards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          icon={Database}
          label="Training reviews"
          labelBn="প্রশিক্ষণ রিভিউ"
          value={String(report.train_reviews)}
          delta={
            en
              ? "Earlier split · group-disjoint"
              : "পূর্ববর্তী স্প্লিট"
          }
          lang={lang}
        />
        <StatCard
          icon={CheckCircle2}
          label="Held-out reviews"
          labelBn="হেল্ড-আউট রিভিউ"
          value={String(report.held_out_reviews)}
          delta={
            en
              ? `${report.held_out_flagged} flagged (fuzzy > 30)`
              : `${report.held_out_flagged}টি ফ্ল্যাগড`
          }
          lang={lang}
          accent="sky"
        />
        <StatCard
          icon={ShieldAlert}
          label="Verified fraud cases"
          labelBn="যাচাইকৃত জালিয়াতি"
          value={String(report.held_out_fraud)}
          delta={
            en
              ? `${report.held_out_unflagged_fraud} among unflagged reviews`
              : `${report.held_out_unflagged_fraud}টি আনফ্ল্যাগড রিভিউতে`
          }
          deltaUp={false}
          lang={lang}
          accent="violet"
        />
        <StatCard
          icon={ListChecks}
          label="Review budget (K)"
          labelBn="রিভিউ বাজেট (K)"
          value={String(report.moderation_budget)}
          delta={
            en
              ? "Highest-ranked reviews inspected"
              : "শীর্ষ-র‍্যাঙ্কড রিভিউ পরিদর্শন"
          }
          lang={lang}
          accent="amber"
        />
      </div>

      {/* Horizontal bar chart: Fraud caught in top K */}
      <div className="rounded-xl border border-line bg-white p-4 sm:p-5">
        <CardHeader
          title={
            en
              ? `Fraud caught in the top ${report.moderation_budget} (K)`
              : `শীর্ষ ${report.moderation_budget} (K)-এ ধরা পড়া জালিয়াতি`
          }
          subtitle={
            en
              ? `K = ${report.moderation_budget} is the number of highest-ranked reviews an admin can inspect. Scale is out of ${report.held_out_fraud} verified fraud cases in the held-out cohort.`
              : `K = ${report.moderation_budget} হলো একজন অ্যাডমিন যে কয়টি শীর্ষ-র‍্যাঙ্কড রিভিউ পরিদর্শন করতে পারেন।`
          }
          className="mb-4"
        />

        <div
          className="space-y-3.5"
          role="list"
          aria-label={
            en
              ? "Fraud caught in top K by model"
              : "মডেল অনুযায়ী শীর্ষ K-এ ধরা পড়া জালিয়াতি"
          }
        >
          {MODEL_META.map((meta) => {
            const metrics: BenchmarkModelMetrics | undefined =
              report.models[meta.key];
            const widthPct = metrics
              ? Math.min(100, (metrics.fraud_in_top_k / maxFraudScale) * 100)
              : 0;

            return (
              <div key={meta.key} role="listitem" className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                  <span className="font-medium text-ink">
                    {en ? meta.label : meta.labelBn}
                  </span>
                  {metrics ? (
                    <span className="font-mono mk-tabular font-semibold text-ink">
                      {metrics.fraud_in_top_k} / {report.held_out_fraud}{" "}
                      <span className="text-[11.5px] font-normal text-ink-3">
                        ({fmtPct(metrics.recall_at_k)} recall)
                      </span>
                    </span>
                  ) : (
                    <span className="text-[12px] font-medium text-ink-4">
                      {en ? "Unavailable (skipped)" : "অনুপলব্ধ"}
                    </span>
                  )}
                </div>
                <div
                  className="h-3 rounded-full bg-subtle overflow-hidden"
                  role="meter"
                  aria-label={en ? meta.label : meta.labelBn}
                  aria-valuemin={0}
                  aria-valuemax={report.held_out_fraud}
                  aria-valuenow={metrics ? metrics.fraud_in_top_k : 0}
                >
                  {metrics ? (
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
                      style={{ width: `${widthPct}%` }}
                    />
                  ) : (
                    <div className="h-full w-full bg-subtle/60" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Additional visual graphs: Ranking Metrics & Budget/Cohort Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <RankingMetricsChart report={report} lang={lang} />
        <BudgetBreakdownChart report={report} lang={lang} />
      </div>

      {/* Accessible comparison table */}
      <div className="space-y-2.5">
        <TableContainer>
          <Table aria-label={en ? "Fraud model benchmark comparison" : "মডেল তুলনা সারণী"}>
            <TableHead>
              <TableHeaderCell>{en ? "Model" : "মডেল"}</TableHeaderCell>
              <TableHeaderCell align="right">
                {en
                  ? `Fraud caught (top ${report.moderation_budget})`
                  : `ধরা পড়া জালিয়াতি`}
              </TableHeaderCell>
              <TableHeaderCell align="right">Precision@K</TableHeaderCell>
              <TableHeaderCell align="right">Recall@K</TableHeaderCell>
              <TableHeaderCell align="right">PR-AUC</TableHeaderCell>
              <TableHeaderCell align="right">
                {en ? "Cutoff ties" : "কাটঅফ টাই"}
              </TableHeaderCell>
            </TableHead>
            <tbody>
              {MODEL_META.map((meta) => {
                const m = report.models[meta.key];
                return (
                  <TableRow key={meta.key}>
                    <TableCell className="font-medium text-ink whitespace-nowrap">
                      {en ? meta.label : meta.labelBn}
                    </TableCell>
                    {m ? (
                      <>
                        <TableCell align="right" className="font-mono mk-tabular font-semibold text-ink">
                          {m.fraud_in_top_k}
                        </TableCell>
                        <TableCell align="right" className="font-mono mk-tabular text-ink-2">
                          {fmtPct(m.precision_at_k)}
                        </TableCell>
                        <TableCell align="right" className="font-mono mk-tabular text-ink-2">
                          {fmtPct(m.recall_at_k)}
                        </TableCell>
                        <TableCell align="right" className="font-mono mk-tabular text-ink-2">
                          {m.pr_auc.toFixed(3)}
                        </TableCell>
                        <TableCell align="right" className="font-mono mk-tabular text-ink-2">
                          {m.tied_at_cutoff}
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell align="right" className="text-ink-4">
                          {en ? "Unavailable" : "অনুপলব্ধ"}
                        </TableCell>
                        <TableCell align="right" className="text-ink-4">
                          {en ? "Unavailable" : "অনুপলব্ধ"}
                        </TableCell>
                        <TableCell align="right" className="text-ink-4">
                          {en ? "Unavailable" : "অনুপলব্ধ"}
                        </TableCell>
                        <TableCell align="right" className="text-ink-4">
                          {en ? "Unavailable" : "অনুপলব্ধ"}
                        </TableCell>
                        <TableCell align="right" className="text-ink-4">
                          {en ? "Unavailable" : "অনুপলব্ধ"}
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                );
              })}
            </tbody>
          </Table>
        </TableContainer>

        <div className="text-[12px] text-ink-3 space-y-1 px-1">
          <p>
            <strong className="font-medium text-ink-2">Precision@K:</strong>{" "}
            {en
              ? `Share of the ${report.moderation_budget} inspected reviews that were verified fraudulent.`
              : `পরিদর্শিত ${report.moderation_budget}টি রিভিউয়ের মধ্যে যাচাইকৃত জাল রিভিউয়ের অনুপাত।`}{" "}
            <strong className="font-medium text-ink-2 ml-2">Recall@K:</strong>{" "}
            {en
              ? `Share of all ${report.held_out_fraud} held-out fraudulent reviews caught in the top ${report.moderation_budget}.`
              : `হেল্ড-আউট সেটের সব ${report.held_out_fraud}টি জাল রিভিউয়ের মধ্যে ধরা পড়া অংশ।`}
          </p>
          <p>
            <strong className="font-medium text-ink-2">PR-AUC:</strong>{" "}
            <span className="capitalize">{report.pr_auc_method}</span>.{" "}
            <strong className="font-medium text-ink-2 ml-2">
              {en ? "Cohort context:" : "কোহর্ট প্রসঙ্গ:"}
            </strong>{" "}
            {en
              ? `${report.held_out_flagged} held-out reviews were flagged by fuzzy logic (> 30), and ${report.held_out_unflagged_fraud} verified fraud cases occurred among unflagged reviews.`
              : `${report.held_out_flagged}টি হেল্ড-আউট রিভিউ ফাজি লজিকে ফ্ল্যাগ হয়েছিল এবং ${report.held_out_unflagged_fraud}টি জাল রিভিউ আনফ্ল্যাগড ছিল।`}
          </p>
        </div>
      </div>
    </div>
  );
}

function RankingMetricsChart({
  report,
  lang,
}: {
  report: BenchmarkReport;
  lang: Lang;
}) {
  const en = lang === "en";
  const metricsList: {
    key: "precision_at_k" | "recall_at_k" | "pr_auc";
    label: string;
    labelBn: string;
  }[] = [
    { key: "precision_at_k", label: "Precision@K", labelBn: "Precision@K" },
    { key: "recall_at_k", label: "Recall@K", labelBn: "Recall@K" },
    { key: "pr_auc", label: "PR-AUC", labelBn: "PR-AUC" },
  ];

  return (
    <div className="rounded-xl border border-line bg-white p-4 sm:p-5 flex flex-col justify-between">
      <div>
        <CardHeader
          title={
            en
              ? "Precision@K, Recall@K & PR-AUC"
              : "Precision@K, Recall@K ও PR-AUC তুলনা"
          }
          subtitle={
            en
              ? "Higher is better (0%–100%). Compares ranking quality across all evaluated models."
              : "বেশি মান ভালো (০%–১০০%)। সব মডেলের র‍্যাঙ্কিং মানের তুলনা।"
          }
          className="mb-3"
        />

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-4 text-[11.5px] text-ink-2">
          {MODEL_META.map((meta) => {
            const available = Boolean(report.models[meta.key]);
            return (
              <span
                key={meta.key}
                className={`inline-flex items-center gap-1.5 ${
                  available ? "" : "opacity-50"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2.5 h-2.5 rounded-xs ${meta.dotClass}`}
                />
                <span>{en ? meta.shortLabel : meta.shortLabelBn}</span>
                {!available && (
                  <span className="text-ink-4">
                    ({en ? "unavailable" : "অনুপলব্ধ"})
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>

      {/* Grouped vertical bar chart with 0/50/100% gridlines */}
      <div
        className="relative pt-4 pb-1"
        role="img"
        aria-label={
          en
            ? "Grouped bar chart comparing Precision@K, Recall@K, and PR-AUC across models"
            : "মডেলগুলোর Precision@K, Recall@K এবং PR-AUC তুলনামূলক চার্ট"
        }
      >
        <div className="grid grid-cols-3 gap-3 sm:gap-5 items-end">
          {metricsList.map((metric) => (
            <div key={metric.key} className="space-y-2">
              <div className="relative h-36 border-b border-line-strong flex items-end justify-center gap-1.5 sm:gap-2 px-1">
                {/* 50% and 100% horizontal reference lines */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-1/2 border-t border-dashed border-line"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line"
                />

                {MODEL_META.map((meta) => {
                  const modelMetrics = report.models[meta.key];
                  const val = modelMetrics ? modelMetrics[metric.key] : null;
                  const heightPct = val !== null ? Math.max(4, val * 100) : 0;

                  return (
                    <div
                      key={meta.key}
                      className="relative z-10 flex flex-col items-center justify-end h-full flex-1 max-w-[34px]"
                    >
                      {val !== null ? (
                        <>
                          <span className="text-[10px] font-mono mk-tabular text-ink-2 mb-1 leading-none">
                            {Math.round(val * 100)}%
                          </span>
                          <div
                            className={`w-full rounded-t-md transition-all duration-300 ${meta.barClass}`}
                            style={{ height: `${heightPct}%` }}
                            title={`${meta.shortLabel} ${metric.label}: ${(val * 100).toFixed(1)}%`}
                          />
                        </>
                      ) : (
                        <div
                          className="w-full h-2 rounded-t-sm bg-subtle border border-dashed border-line-strong"
                          title={`${meta.shortLabel}: ${en ? "Unavailable" : "অনুপলব্ধ"}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="text-center text-[11.5px] font-medium text-ink-2">
                {en ? metric.label : metric.labelBn}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BudgetBreakdownChart({
  report,
  lang,
}: {
  report: BenchmarkReport;
  lang: Lang;
}) {
  const en = lang === "en";
  const flaggedFraud = Math.max(
    0,
    report.held_out_fraud - report.held_out_unflagged_fraud
  );
  const fraudTotal = Math.max(1, report.held_out_fraud);
  const flaggedPct = (flaggedFraud / fraudTotal) * 100;
  const unflaggedPct = (report.held_out_unflagged_fraud / fraudTotal) * 100;

  return (
    <div className="rounded-xl border border-line bg-white p-4 sm:p-5 flex flex-col justify-between space-y-5">
      <div>
        <CardHeader
          title={
            en
              ? `Top-${report.moderation_budget} inspection yield`
              : `শীর্ষ-${report.moderation_budget} পরিদর্শন দক্ষতা`
          }
          subtitle={
            en
              ? `Of the ${report.moderation_budget} reviews an admin inspects, how many are verified fraud vs. genuine.`
              : `অ্যাডমিনের পরিদর্শিত ${report.moderation_budget}টি রিভিউয়ের মধ্যে কতটি জাল বনাম সঠিক।`
          }
          className="mb-3"
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-3 text-[11.5px] text-ink-2">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-xs bg-brand" />
            <span>{en ? "Verified fraud caught" : "ধরা পড়া জাল রিভিউ"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-xs bg-subtle border border-line-strong"
            />
            <span>{en ? "Non-fraud in top K" : "শীর্ষ K-এ সঠিক রিভিউ"}</span>
          </span>
        </div>

        <div className="space-y-3">
          {MODEL_META.map((meta) => {
            const m = report.models[meta.key];
            const caught = m ? m.fraud_in_top_k : 0;
            const nonFraud = m
              ? Math.max(0, report.moderation_budget - m.fraud_in_top_k)
              : 0;
            const caughtPct = m
              ? (caught / Math.max(1, report.moderation_budget)) * 100
              : 0;

            return (
              <div key={meta.key} className="space-y-1">
                <div className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="font-medium text-ink">
                    {en ? meta.shortLabel : meta.shortLabelBn}
                  </span>
                  {m ? (
                    <span className="font-mono mk-tabular text-ink-2">
                      {caught} {en ? "fraud" : "জাল"} · {nonFraud}{" "}
                      {en ? "non-fraud" : "সঠিক"}
                    </span>
                  ) : (
                    <span className="text-ink-4">
                      {en ? "Unavailable" : "অনুপলব্ধ"}
                    </span>
                  )}
                </div>
                <div className="h-3 rounded-full bg-subtle border border-line overflow-hidden flex">
                  {m ? (
                    <div
                      className="h-full bg-brand transition-all duration-300"
                      style={{ width: `${caughtPct}%` }}
                      title={`${caught} / ${report.moderation_budget}`}
                    />
                  ) : (
                    <div className="h-full w-full bg-subtle/60" />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Cohort context bar: Flagged vs Unflagged fraud */}
      <div className="pt-3 border-t border-line space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
          <span className="font-semibold text-ink">
            {en
              ? "Held-out fraud by fuzzy flag (> 30)"
              : "ফাজি ফ্ল্যাগ (> ৩০) অনুযায়ী হেল্ড-আউট জালিয়াতি"}
          </span>
          <span className="font-mono mk-tabular text-ink-2">
            {flaggedFraud} {en ? "flagged" : "ফ্ল্যাগড"} ·{" "}
            {report.held_out_unflagged_fraud}{" "}
            {en ? "unflagged" : "আনফ্ল্যাগড"}
          </span>
        </div>
        <div
          className="h-3 rounded-full bg-subtle overflow-hidden flex"
          role="img"
          aria-label={
            en
              ? `${flaggedFraud} flagged fraud and ${report.held_out_unflagged_fraud} unflagged fraud`
              : `${flaggedFraud}টি ফ্ল্যাগড এবং ${report.held_out_unflagged_fraud}টি আনফ্ল্যাগড জালিয়াতি`
          }
        >
          <div
            className="h-full bg-navy transition-all duration-300"
            style={{ width: `${flaggedPct}%` }}
          />
          <div
            className="h-full bg-danger transition-all duration-300"
            style={{ width: `${unflaggedPct}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-2 h-2 rounded-xs bg-navy" />
            <span>
              {en
                ? `Flagged by fuzzy (> 30): ${flaggedFraud}`
                : `ফাজি ফ্ল্যাগড (> ৩০): ${flaggedFraud}`}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-2 h-2 rounded-xs bg-danger" />
            <span>
              {en
                ? `Missed by fuzzy threshold (≤ 30): ${report.held_out_unflagged_fraud}`
                : `ফাজি সীমার নিচে (≤ ৩০): ${report.held_out_unflagged_fraud}`}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}

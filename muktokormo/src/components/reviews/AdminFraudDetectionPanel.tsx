"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Gauge, RefreshCw, ScanSearch, ShieldAlert, Sparkles } from "lucide-react";
import { Button, EmptyState, Modal, StatusPill, type StatusTone } from "@/components/ui";
import { StatCard } from "@/components/dashboard/Primitives";

type Lang = "en" | "bn";
type Direction = "client_to_freelancer" | "freelancer_to_client";
type Classification = "likely_genuine" | "suspicious" | "high_risk";
type Status = "pending_review" | "verified_genuine" | "confirmed_fraud" | "dismissed" | "not_queued";
type ByDirection = Record<Direction, number>;

interface Person { id: string; name: string; email: string; createdAt: string }
interface Rule { ruleId: string; stage: string; description: string; firingStrength: number; outputSet: string }
interface Verification {
  id: string;
  status: Status;
  admin_decision: string | null;
  admin_notes: string | null;
  reviewed_at: string | null;
  created_at: string;
  reviewed_by_name: string | null;
}
interface Item {
  analysis: {
    review_id: string;
    direction: Direction;
    text_similarity_score: number;
    review_frequency_score: number;
    account_age_risk_score: number;
    transaction_authenticity_risk_score: number;
    reciprocal_behavior_score: number;
    rating_anomaly_score: number;
    content_transaction_risk: number;
    behavioral_risk: number;
    fraud_score: number;
    classification: Classification;
    activated_rules: Rule[];
    reasons: string[];
    feature_evidence: { transactionChecks?: { check: string; passed: boolean; effect: number }[] };
    analyzed_at: string;
    engine_version: string;
  };
  review: {
    id: string;
    overall_rating: number;
    feedback: string | null;
    moderation_status: string;
    created_at: string;
    category_ratings: Record<string, number>;
  } | null;
  reviewer: Person | null;
  reviewee: Person | null;
  reviewerFlagged: boolean;
  contract: {
    contract_code: string | null;
    status: string;
    payment_status: string;
    total_amount: number;
    released_amount: number;
    project_title: string | null;
  } | null;
  status: Status;
  history: Verification[];
}
interface Summary {
  totalAnalyzed: number;
  unanalyzedReviews: number;
  byDirection: ByDirection;
  highRiskPending: ByDirection;
  suspiciousPending: ByDirection;
  verifiedGenuine: ByDirection;
  confirmedFraud: ByDirection;
  dismissed: number;
}

const CLASS_META: Record<Classification, { label: string; tone: StatusTone; bar: string }> = {
  likely_genuine: { label: "Likely genuine", tone: "emerald", bar: "bg-success" },
  suspicious: { label: "Suspicious", tone: "amber", bar: "bg-accent" },
  high_risk: { label: "High risk", tone: "rose", bar: "bg-danger" },
};
const STATUS_META: Record<Status, { label: string; tone: StatusTone }> = {
  pending_review: { label: "Pending review", tone: "amber" },
  verified_genuine: { label: "Verified genuine", tone: "emerald" },
  confirmed_fraud: { label: "Confirmed fraud", tone: "rose" },
  dismissed: { label: "Dismissed", tone: "slate" },
  not_queued: { label: "Not queued", tone: "slate" },
};
const DIRECTION_LABEL: Record<Direction, string> = {
  client_to_freelancer: "Client → Freelancer",
  freelancer_to_client: "Freelancer → Client",
};
const FEATURES: { key: keyof Item["analysis"]; label: string; stage: string }[] = [
  { key: "text_similarity_score", label: "Text similarity", stage: "FIS 1" },
  { key: "account_age_risk_score", label: "Account age risk", stage: "FIS 1" },
  { key: "transaction_authenticity_risk_score", label: "Transaction authenticity risk", stage: "FIS 1" },
  { key: "review_frequency_score", label: "Review frequency", stage: "FIS 2" },
  { key: "reciprocal_behavior_score", label: "Reciprocal behavior", stage: "FIS 2" },
  { key: "rating_anomaly_score", label: "Rating pattern anomaly", stage: "FIS 2" },
];

const fmtDate = (value: string | null | undefined) => (value ? new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "–");
const split = (d: ByDirection) => `C→F ${d.client_to_freelancer} · F→C ${d.freelancer_to_client}`;
const total = (d: ByDirection) => d.client_to_freelancer + d.freelancer_to_client;
const bandOf = (score: number): Classification => (score <= 30 ? "likely_genuine" : score <= 60 ? "suspicious" : "high_risk");

function ScoreBadge({ score }: { score: number }) {
  const cls = bandOf(Number(score));
  const color = cls === "high_risk" ? "bg-danger-soft text-danger-strong border-danger-border" : cls === "suspicious" ? "bg-accent-soft text-accent-strong border-accent/30" : "bg-success-soft text-success border-success-border";
  return <span className={`inline-flex items-center justify-center min-w-[3.25rem] px-2 py-0.5 rounded-md border text-[12px] font-semibold font-mono mk-tabular ${color}`}>{Number(score).toFixed(1)}</span>;
}

function ScoreBar({ label, value, hint, strong = false }: { label: string; value: number; hint?: string; strong?: boolean }) {
  const v = Math.max(0, Math.min(100, Number(value)));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
        <span className={strong ? "font-semibold text-ink" : "text-ink-2"}>
          {label} {hint && <span className="text-[11px] text-ink-4">· {hint}</span>}
        </span>
        <span className="font-mono mk-tabular font-semibold text-ink">{v.toFixed(1)}</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-subtle overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={label}>
        <div className={`h-full rounded-full ${CLASS_META[bandOf(v)].bar}`} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export default function AdminFraudDetectionPanel({ lang = "en" }: { lang?: Lang }) {
  const en = lang === "en";
  const [summary, setSummary] = useState<Summary | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({ classification: "", direction: "", verificationStatus: "pending_review", minScore: "" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [batchNote, setBatchNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== ""));
      const res = await fetch(`/api/admin/reviews/fraud?${query}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.error || "Failed to load the fraud queue.");
        return;
      }
      setSummary(json.summary);
      setItems(json.items);
      setError(null);
    } catch {
      setError("Network error while loading the fraud queue.");
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const selected = items.find((item) => item.analysis.review_id === selectedId) ?? null;

  async function post(url: string, body: Record<string, unknown>, key: string) {
    setBusy(key);
    setActionError(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setActionError(json?.error || "The request failed. Nothing was changed.");
        return null;
      }
      return json;
    } catch {
      setActionError("Network error. Nothing was changed.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function decide(decision: string) {
    if (!selected) return;
    const done = await post(`/api/admin/reviews/fraud/${selected.analysis.review_id}/verify`, { decision, notes }, decision);
    if (done) {
      setNotes("");
      await load();
    }
  }

  async function rerun() {
    if (!selected) return;
    const done = await post("/api/admin/reviews/fraud/reanalyze", { reviewId: selected.analysis.review_id }, "rerun");
    if (done) await load();
  }

  async function analyseBacklog() {
    const done = await post("/api/admin/reviews/fraud/reanalyze", { unanalyzed: true, limit: 200 }, "batch");
    if (done) {
      setBatchNote(`Analysed ${done.analyzed} review(s)${done.failed ? `, ${done.failed} failed` : ""}${done.remaining ? `, ${done.remaining} left` : ""}.`);
      await load();
    }
  }

  const selectClass = "h-9 px-2.5 rounded-lg border border-line-strong bg-white text-[12.5px] text-ink";

  return (
    <div className="space-y-5">
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <StatCard icon={ScanSearch} label="Total analysed" labelBn="মোট বিশ্লেষিত" value={String(summary.totalAnalyzed)} delta={split(summary.byDirection)} lang={lang} />
          <StatCard icon={ShieldAlert} label="High risk pending" labelBn="উচ্চ ঝুঁকি (অপেক্ষমাণ)" value={String(total(summary.highRiskPending))} delta={split(summary.highRiskPending)} deltaUp={false} lang={lang} accent="violet" />
          <StatCard icon={Gauge} label="Suspicious pending" labelBn="সন্দেহজনক (অপেক্ষমাণ)" value={String(total(summary.suspiciousPending))} delta={split(summary.suspiciousPending)} deltaUp={false} lang={lang} accent="amber" />
          <StatCard icon={CheckCircle2} label="Verified genuine" labelBn="যাচাইকৃত সঠিক" value={String(total(summary.verifiedGenuine))} delta={split(summary.verifiedGenuine)} lang={lang} />
          <StatCard icon={ShieldAlert} label="Confirmed fraud" labelBn="নিশ্চিত জালিয়াতি" value={String(total(summary.confirmedFraud))} delta={split(summary.confirmedFraud)} deltaUp={false} lang={lang} accent="sky" />
        </div>
      )}

      <div className="bg-white border border-line rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11.5px] font-medium text-ink-3">
              {en ? "Classification" : "শ্রেণি"}
              <select className={`${selectClass} block mt-1`} value={filters.classification} onChange={(e) => setFilters({ ...filters, classification: e.target.value })}>
                <option value="">All</option>
                <option value="high_risk">High risk</option>
                <option value="suspicious">Suspicious</option>
                <option value="likely_genuine">Likely genuine</option>
              </select>
            </label>
            <label className="text-[11.5px] font-medium text-ink-3">
              {en ? "Direction" : "দিক"}
              <select className={`${selectClass} block mt-1`} value={filters.direction} onChange={(e) => setFilters({ ...filters, direction: e.target.value })}>
                <option value="">Both</option>
                <option value="client_to_freelancer">Client → Freelancer</option>
                <option value="freelancer_to_client">Freelancer → Client</option>
              </select>
            </label>
            <label className="text-[11.5px] font-medium text-ink-3">
              {en ? "Verification" : "যাচাই"}
              <select className={`${selectClass} block mt-1`} value={filters.verificationStatus} onChange={(e) => setFilters({ ...filters, verificationStatus: e.target.value })}>
                <option value="">Any</option>
                <option value="pending_review">Pending review</option>
                <option value="verified_genuine">Verified genuine</option>
                <option value="confirmed_fraud">Confirmed fraud</option>
                <option value="dismissed">Dismissed</option>
                <option value="not_queued">Not queued</option>
              </select>
            </label>
            <label className="text-[11.5px] font-medium text-ink-3">
              {en ? "Min score" : "ন্যূনতম স্কোর"}
              <input type="number" min={0} max={100} value={filters.minScore} onChange={(e) => setFilters({ ...filters, minScore: e.target.value })} className={`${selectClass} block mt-1 w-24 font-mono`} placeholder="0" />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary && summary.unanalyzedReviews > 0 && (
              <Button size="sm" variant="outline" loading={busy === "batch"} leftIcon={<Sparkles className="w-3.5 h-3.5" />} onClick={() => void analyseBacklog()}>
                {en ? `Analyse ${summary.unanalyzedReviews} unanalysed` : `${summary.unanalyzedReviews}টি বিশ্লেষণ করুন`}
              </Button>
            )}
            <Button size="sm" variant="ghost" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void load()}>
              {en ? "Refresh" : "রিফ্রেশ"}
            </Button>
          </div>
        </div>
        {batchNote && <p className="px-5 pt-3 text-[12.5px] text-ink-3">{batchNote}</p>}
        {error && <p role="alert" className="px-5 py-3 text-[13px] text-danger-strong">{error}</p>}
        {!selected && actionError && <p role="alert" className="px-5 py-3 text-[13px] text-danger-strong">{actionError}</p>}

        {loading ? (
          <div className="p-6 h-28 animate-pulse" aria-busy="true" />
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<ShieldAlert className="w-6 h-6" />}
              title={en ? "No reviews match these filters" : "কোনো রিভিউ পাওয়া যায়নি"}
              description={en ? "Every new review is scored automatically. Suspicious and high-risk reviews are queued here for a human decision; nothing is hidden automatically." : "নতুন রিভিউ স্বয়ংক্রিয়ভাবে স্কোর হয়; সন্দেহজনক রিভিউ মানব যাচাইয়ের জন্য এখানে আসে।"}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-[12.5px]">
              <thead className="bg-canvas text-ink-3 text-left">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Score</th>
                  <th className="px-4 py-2.5 font-medium">Classification</th>
                  <th className="px-4 py-2.5 font-medium">Direction</th>
                  <th className="px-4 py-2.5 font-medium">Reviewer → reviewed user</th>
                  <th className="px-4 py-2.5 font-medium text-right">Rating</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Analysed</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((item) => (
                  <tr key={item.analysis.review_id} className="hover:bg-canvas/60">
                    <td className="px-4 py-3"><ScoreBadge score={item.analysis.fraud_score} /></td>
                    <td className="px-4 py-3"><StatusPill label={CLASS_META[item.analysis.classification].label} tone={CLASS_META[item.analysis.classification].tone} /></td>
                    <td className="px-4 py-3"><span className="inline-flex px-2 py-0.5 rounded-md bg-subtle border border-line text-[11.5px] text-ink-2 whitespace-nowrap">{DIRECTION_LABEL[item.analysis.direction]}</span></td>
                    <td className="px-4 py-3 text-ink-2">
                      <span className="font-medium text-ink">{item.reviewer?.name || "–"}</span>
                      {item.reviewerFlagged && <span className="ml-1.5 text-[10.5px] font-semibold text-danger-strong">FLAGGED</span>}
                      <span className="text-ink-4"> → </span>
                      {item.reviewee?.name || "–"}
                    </td>
                    <td className="px-4 py-3 text-right font-mono mk-tabular">{item.review ? Number(item.review.overall_rating).toFixed(2) : "–"}</td>
                    <td className="px-4 py-3"><StatusPill label={STATUS_META[item.status].label} tone={STATUS_META[item.status].tone} /></td>
                    <td className="px-4 py-3 text-ink-3 whitespace-nowrap">{fmtDate(item.analysis.analyzed_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => { setSelectedId(item.analysis.review_id); setActionError(null); setNotes(""); }}>
                        {en ? "Inspect" : "দেখুন"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={en ? "Fraud inspection & verification" : "জালিয়াতি যাচাই"}
        subtitle={selected ? `${DIRECTION_LABEL[selected.analysis.direction]} · ${selected.reviewer?.name ?? "?"} → ${selected.reviewee?.name ?? "?"}` : undefined}
        maxWidthClass="max-w-4xl"
        bodyClassName="p-5 sm:p-6 overflow-y-auto"
      >
        {selected && <Inspection item={selected} />}
        {selected && (
          <div className="mt-6 space-y-3 border-t border-line pt-5">
            <label className="block">
              <span className="block text-[13px] font-medium text-ink-2 mb-1.5">
                {en ? "Decision notes (required to hide a review; audited and sent to the reviewer)" : "সিদ্ধান্তের নোট"}
              </span>
              <textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg bg-white border border-line-strong text-sm px-3 py-2.5 focus:outline-none focus:border-brand focus:ring-4 focus:ring-brand/12" />
            </label>
            {actionError && <p role="alert" className="text-[13px] text-danger-strong">{actionError}</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" loading={busy === "override_genuine" || busy === "approve"} disabled={busy !== null}
                onClick={() => void decide(selected.analysis.classification === "likely_genuine" ? "approve" : "override_genuine")}>
                {en ? "Verify as genuine" : "সঠিক হিসেবে যাচাই"}
              </Button>
              <Button size="sm" variant="danger" loading={busy === "hide_review"} disabled={busy !== null} onClick={() => void decide("hide_review")}>
                {en ? "Confirm fraud & hide review" : "জালিয়াতি নিশ্চিত ও লুকান"}
              </Button>
              <Button size="sm" variant="secondary" loading={busy === "flag_account"} disabled={busy !== null} onClick={() => void decide("flag_account")}>
                {en ? "Confirm fraud & flag account" : "অ্যাকাউন্ট চিহ্নিত করুন"}
              </Button>
              <Button size="sm" variant="ghost" loading={busy === "dismiss"} disabled={busy !== null} onClick={() => void decide("dismiss")}>
                {en ? "Dismiss" : "বাতিল"}
              </Button>
              <Button size="sm" variant="outline" loading={busy === "rerun"} disabled={busy !== null} leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void rerun()} className="ml-auto">
                {en ? "Re-run analysis" : "আবার বিশ্লেষণ"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Inspection({ item }: { item: Item }) {
  const a = item.analysis;
  const checks = a.feature_evidence?.transactionChecks ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <ScoreBadge score={a.fraud_score} />
        <StatusPill label={CLASS_META[a.classification].label} tone={CLASS_META[a.classification].tone} />
        <StatusPill label={STATUS_META[item.status].label} tone={STATUS_META[item.status].tone} />
        {item.review && <span className="text-[12px] text-ink-3">Review is {item.review.moderation_status.toLowerCase()} · engine {a.engine_version}</span>}
      </div>

      <section className="grid md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-line p-4 space-y-2">
          <p className="text-[12px] font-semibold text-ink-3 uppercase tracking-wide">Review</p>
          <p className="text-[13px] text-ink"><span className="font-semibold font-mono">{item.review ? Number(item.review.overall_rating).toFixed(2) : "–"}★</span> · {fmtDate(item.review?.created_at)}</p>
          <p className="text-[13.5px] text-ink-2 leading-relaxed whitespace-pre-wrap">{item.review?.feedback || "–"}</p>
          <p className="text-[12px] text-ink-4">
            Reviewer account created {fmtDate(item.reviewer?.createdAt)}
            {item.reviewerFlagged && <span className="ml-1 font-semibold text-danger-strong">· account flagged</span>}
          </p>
        </div>
        <div className="rounded-lg border border-line p-4 space-y-2">
          <p className="text-[12px] font-semibold text-ink-3 uppercase tracking-wide">Contract & payment (platform records)</p>
          {item.contract ? (
            <p className="text-[13px] text-ink-2">
              {item.contract.project_title ?? item.contract.contract_code} · {item.contract.status} · payment {item.contract.payment_status} · ৳{Number(item.contract.released_amount).toLocaleString("en-US")} of ৳{Number(item.contract.total_amount).toLocaleString("en-US")} released
            </p>
          ) : (
            <p className="text-[13px] text-danger-strong">No contract record found.</p>
          )}
          <ul className="space-y-1">
            {checks.map((c) => (
              <li key={c.check} className="flex items-start gap-1.5 text-[12.5px]">
                <span aria-hidden="true" className={c.passed ? "text-success" : "text-danger-strong"}>{c.passed ? "✓" : "✗"}</span>
                <span className="text-ink-2">{c.check}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="grid md:grid-cols-2 gap-6">
        <div className="space-y-3">
          <p className="text-[13px] font-semibold text-ink">Normalised inputs (0–100, higher = more suspicious)</p>
          {FEATURES.map((f) => <ScoreBar key={f.key} label={f.label} hint={f.stage} value={Number(a[f.key])} />)}
        </div>
        <div className="space-y-3">
          <p className="text-[13px] font-semibold text-ink">Hierarchical fuzzy inference</p>
          <ScoreBar label="FIS 1 · Content & transaction risk" value={a.content_transaction_risk} />
          <ScoreBar label="FIS 2 · Behavioral risk" value={a.behavioral_risk} />
          <ScoreBar label="FIS 3 · Final fraud score" value={a.fraud_score} strong />
          <p className="text-[11.5px] text-ink-4">Mamdani min/max inference, centroid defuzzification. 0–30 likely genuine, 31–60 suspicious, 61–100 high risk.</p>
        </div>
      </section>

      <section className="grid md:grid-cols-2 gap-6">
        <div>
          <p className="text-[13px] font-semibold text-ink mb-2">Why this score</p>
          <ul className="list-disc pl-5 space-y-1.5 text-[13px] text-ink-2">
            {a.reasons.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
        </div>
        <div>
          <p className="text-[13px] font-semibold text-ink mb-2">Activated fuzzy rules</p>
          <ul className="space-y-1.5">
            {a.activated_rules.map((rule) => (
              <li key={`${rule.stage}-${rule.ruleId}`} className="rounded-md border border-line px-2.5 py-1.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-ink">{rule.stage} · {rule.ruleId}</span>
                  <span className="font-mono mk-tabular text-ink-3">μ = {rule.firingStrength.toFixed(2)}</span>
                </div>
                <p className="text-ink-2 mt-0.5">{rule.description}</p>
                <div className="mt-1 h-1 rounded-full bg-subtle overflow-hidden">
                  <div className={`h-full ${rule.outputSet === "high_risk" ? "bg-danger" : rule.outputSet === "suspicious" ? "bg-accent" : "bg-success"}`} style={{ width: `${rule.firingStrength * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <p className="text-[13px] font-semibold text-ink mb-2">Audit history</p>
        {item.history.length === 0 ? (
          <p className="text-[12.5px] text-ink-3">Not queued (scored as likely genuine). An admin can still record a decision.</p>
        ) : (
          <ol className="space-y-1.5">
            {item.history.map((v) => (
              <li key={v.id} className="text-[12.5px] text-ink-2 flex flex-wrap gap-x-2">
                <span className="text-ink-4 font-mono">{fmtDate(v.reviewed_at ?? v.created_at)}</span>
                <span className="font-medium text-ink">{STATUS_META[v.status].label}</span>
                {v.admin_decision && <span>({v.admin_decision.replace(/_/g, " ")})</span>}
                {v.reviewed_by_name && <span>by {v.reviewed_by_name}</span>}
                {v.admin_notes && <span className="text-ink-3">“{v.admin_notes}”</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

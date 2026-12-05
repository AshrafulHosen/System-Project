"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

const actions: Record<string, { label: string; status: string }[]> = {
  draft: [{ label: "Cancel draft", status: "cancelled" }],
  open: [{ label: "Pause applications", status: "paused" }, { label: "Close listing", status: "closed" }],
  paused: [{ label: "Resume applications", status: "open" }, { label: "Close listing", status: "closed" },
    { label: "Cancel project", status: "cancelled" }],
};

export default function ProjectListingActions({ id, status, onChange }: {
  id: string; status: string; onChange: () => void;
}) {
  const db = useMemo(() => createClient(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const transitions = actions[status];
  if (!transitions) return null;

  const change = async (next: string, label: string) => {
    if (busy || !window.confirm(`${label}?`)) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await db.from("projects").update({ status: next })
        .eq("id", id).eq("status", status).select("id").maybeSingle();
      if (error || !data) {
        setError(error?.message ?? "The listing has changed. Reload and try again.");
      } else {
        onChange();
      }
    } catch {
      setError("Could not update the listing. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <Link className="px-3 py-2 rounded border border-line text-xs font-semibold" href={`/post-job/${id}`}>
        {status === "draft" ? "Edit or publish draft" : "Edit project"}
      </Link>
      {transitions.map(({ label, status }) => <button key={status} type="button" disabled={busy}
        onClick={() => void change(status, label)} className="px-3 py-2 rounded border border-line text-xs font-semibold">
        {label}
      </button>)}
      {error && <p className="w-full text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}

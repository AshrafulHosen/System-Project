"use client";

import { useState } from "react";
import type { ContractAgreementChange, WorkspaceContract } from "@/types";

type Props = {
  contract: WorkspaceContract;
  changes: ContractAgreementChange[];
  role: "client" | "freelancer" | "admin";
  onChanged: () => Promise<void>;
};

export default function ContractAgreementChanges({ contract, changes, role, onChanged }: Props) {
  const [editing, setEditing] = useState(false);
  const [scope, setScope] = useState(contract.agreement?.terms.scope ?? "");
  const [deadline, setDeadline] = useState(contract.agreement?.terms.deadline ?? "");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agreement = contract.agreement;
  if (!agreement) return null;
  const pending = changes.find((change) => change.status === "pending");
  const canChange = role !== "admin" && ["PENDING_ACCEPTANCE", "ACTIVE"].includes(contract.stage);

  async function save(action: string, changeId?: string) {
    setWorking(true);
    setError(null);
    try {
      const response = await fetch(`/api/contracts/${contract.id}/changes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, version: agreement?.version, changeId, scope, deadline: deadline || null }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Unable to save your change.");
        return;
      }
      setEditing(false);
      await onChanged();
    } catch {
      setError("Unable to reach the server. Try again.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="space-y-3 border-t border-line pt-4 text-sm">
      <h3 className="font-semibold">Contract change requests</h3>
      {pending && (
        <div className="space-y-2 rounded-lg border border-line bg-canvas p-3">
          <p className="font-medium">Requested by the {pending.requester_role}</p>
          <p className="whitespace-pre-wrap break-words">{pending.proposed_terms.scope}</p>
          <p>Expected completion: {pending.proposed_terms.deadline ?? "Based on the delivery estimate"}</p>
          {canChange && (
            <div className="flex flex-wrap gap-2">
              {pending.requester_role === role ? (
                <button type="button" disabled={working} onClick={() => void save("withdraw", pending.id)}
                  className="rounded border border-line px-3 py-1.5">Withdraw request</button>
              ) : (
                <>
                  <button type="button" disabled={working} onClick={() => void save("accept", pending.id)}
                    className="rounded bg-navy px-3 py-1.5 text-white disabled:opacity-50">Accept change</button>
                  <button type="button" disabled={working} onClick={() => void save("reject", pending.id)}
                    className="rounded border border-line px-3 py-1.5">Decline change</button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {canChange && !pending && (editing ? (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save("request"); }}>
          <label className="block">
            Scope
            <textarea required minLength={20} maxLength={12000} rows={4} value={scope}
              onChange={(event) => setScope(event.target.value)} className="mt-1 w-full rounded border border-line p-2" />
          </label>
          <label className="block">
            Expected completion date
            <input type="date" value={deadline} onChange={(event) => setDeadline(event.target.value)}
              className="ml-2 rounded border border-line p-2" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={working} className="rounded bg-navy px-3 py-1.5 text-white disabled:opacity-50">Send request</button>
            <button type="button" onClick={() => setEditing(false)} className="rounded border border-line px-3 py-1.5">Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => { setScope(agreement.terms.scope); setDeadline(agreement.terms.deadline ?? ""); setEditing(true); }}
          className="rounded border border-line px-3 py-1.5">Request a scope or deadline change</button>
      ))}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {changes.filter((change) => change.status !== "pending").map((change) => (
        <details key={change.id} className="rounded border border-line px-3 py-2">
          <summary className="cursor-pointer">
            Version {change.base_version} change {change.status} · {new Date(change.created_at).toLocaleDateString()}
          </summary>
          <dl className="mt-2 space-y-1">
            <dt className="font-medium">Previous scope</dt><dd className="whitespace-pre-wrap">{change.previous_terms.scope}</dd>
            <dt className="font-medium">Previous deadline</dt><dd>{change.previous_terms.deadline ?? "Based on the delivery estimate"}</dd>
            <dt className="font-medium">Proposed scope</dt><dd className="whitespace-pre-wrap">{change.proposed_terms.scope}</dd>
            <dt className="font-medium">Proposed deadline</dt><dd>{change.proposed_terms.deadline ?? "Based on the delivery estimate"}</dd>
          </dl>
        </details>
      ))}
    </div>
  );
}

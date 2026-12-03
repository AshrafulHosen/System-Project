"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { UserRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/client";

type Factor = { id: string; status: string; name: string };
type Session = { id: string; user_agent: string | null; created_at: string; refreshed_at: string | null; is_current: boolean };
type Event = { id: string; kind: string; created_at: string };
type Enrollment = { id: string; qr: string; secret: string };

const inputClass = "w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-ink";
const buttonClass = "rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondaryButton = "rounded-lg border border-line-strong px-3 py-2 text-sm font-semibold text-ink disabled:opacity-50";
const panelClass = "space-y-4 rounded-xl border border-line bg-white p-5 sm:p-6";

function recentTime(value: string) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(value));
}

export default function SecuritySettings({ role, status, recovery, factors, emailVerified, phoneVerified, sessions, events }: {
  role: UserRole | null; status: string; recovery: boolean; factors: Factor[];
  emailVerified: boolean; phoneVerified: boolean; sessions: Session[]; events: Event[];
}) {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [target, setTarget] = useState<{ factorId: string; action: "verify" | "remove" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verified = factors.filter(({ status }) => status === "verified");
  const active = status === "active";

  async function submit(endpoint: string, body: object) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const response = await fetch(`/api/account/${endpoint}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (response.ok) return data;
      setError(data.error || "Could not complete this request.");
    } catch {
      setError("Could not complete this request. Try again.");
    } finally {
      setBusy(false);
    }
    return null;
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;
    const code = new FormData(event.currentTarget).get("code");
    if (!(await submit("mfa", { ...target, code }))) return;
    setTarget(null);
    setEnrollment(null);
    window.location.reload();
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (values.get("password") !== values.get("confirmation")) {
      setError("The new passwords do not match.");
      return;
    }
    const result = await submit("password", { password: values.get("password"), currentPassword: values.get("currentPassword") });
    if (!result) return;
    form.reset();
    if (result.signedOut) window.location.replace(new URL("/login", window.location.origin));
    else setInfo("Password changed. Sign out all devices from the Sessions section.");
  }

  async function revoke(body: object, all = false) {
    if (!(await submit("sessions", body))) return;
    if (all) window.location.replace(new URL("/login", window.location.origin));
    else {
      setInfo("Selected sessions were signed out.");
      router.refresh();
    }
  }

  async function changeEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const result = await submit("email", { action: "change", email: values.get("email"), currentPassword: values.get("currentPassword") });
    if (result) {
      form.reset();
      setInfo("Check both email addresses for confirmation links.");
    }
  }

  return (
    <div className="mt-6 space-y-5">
      {error && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-danger">{error}</p>}
      {info && <p role="status" className="rounded-lg bg-brand-soft p-3 text-navy">{info}</p>}

      <section className={panelClass}>
        <h2 className="text-xl font-semibold">Authenticator apps</h2>
        {role === "admin" && <p className="text-sm text-ink-2">Administrators must verify an authenticator to access their workspace.</p>}
        {status === "mfa_required" && <p className="text-sm text-ink-2">Choose a verified authenticator to continue.</p>}
        {verified.map((factor) => (
          <div key={factor.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{factor.name} · Verified</span>
            {!active && <button type="button" className={secondaryButton} onClick={() => setTarget({ factorId: factor.id, action: "verify" })}>Use this authenticator</button>}
            {active && role !== "admin" && !recovery && <button type="button" className={secondaryButton} onClick={() => setTarget({ factorId: factor.id, action: "remove" })}>Remove</button>}
          </div>
        ))}
        {!enrollment && !recovery && status !== "mfa_required" && (
          <button type="button" className={buttonClass} disabled={busy} onClick={async () => {
            const result = await submit("mfa", { action: "enroll" });
            if (result) {
              setEnrollment(result);
              setTarget({ factorId: result.id, action: "verify" });
            }
          }}>Add an authenticator</button>
        )}
        {factors.filter(({ status, id }) => status !== "verified" && id !== enrollment?.id).map((factor) => (
          <div key={factor.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span>Unfinished authenticator setup</span>
            <button type="button" className={secondaryButton} disabled={busy} onClick={async () => {
              if (await submit("mfa", { action: "cancel", factorId: factor.id })) router.refresh();
            }}>Remove unfinished setup</button>
          </div>
        ))}
        {enrollment && <div className="space-y-2 text-sm">
          <p>Scan this QR code with your authenticator, then enter its six-digit code.</p>
          <Image src={enrollment.qr} alt="Authenticator setup QR code" width={190} height={190} unoptimized />
          <p>Manual setup key <code className="block break-all font-semibold">{enrollment.secret}</code></p>
          <button type="button" className={secondaryButton} disabled={busy} onClick={async () => {
            if (await submit("mfa", { action: "cancel", factorId: enrollment.id })) {
              setEnrollment(null);
              setTarget(null);
              router.refresh();
            }
          }}>Cancel setup</button>
        </div>}
        {target && <form onSubmit={authenticate} className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm font-semibold">
            <span className="block">Authenticator code</span>
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required className={inputClass} />
          </label>
          <button className={buttonClass} disabled={busy}>{target.action === "remove" ? "Verify and remove" : "Verify code"}</button>
        </form>}
        {!active && <button type="button" className={secondaryButton} onClick={async () => {
          await createClient().auth.signOut({ scope: "local" });
          window.location.replace(new URL("/login", window.location.origin));
        }}>Sign out of this device</button>}
      </section>

      {active && <>
        <section className={panelClass}>
          <h2 className="text-xl font-semibold">Verification</h2>
          <p className="text-sm">Email {emailVerified ? "verified" : "unverified"} · Phone {phoneVerified ? "verified" : "unverified"}</p>
          {!recovery && <details className="space-y-3">
            <summary className="cursor-pointer text-sm font-semibold">Change email address</summary>
            <form className="grid max-w-md gap-3" onSubmit={changeEmail}>
              <label className="space-y-1 text-sm font-semibold">
                <span>New email address</span><input type="email" name="email" autoComplete="email" required className={inputClass} />
              </label>
              <label className="space-y-1 text-sm font-semibold">
                <span>Current password</span><input type="password" name="currentPassword" autoComplete="current-password" required className={inputClass} />
              </label>
              <button className={`${buttonClass} justify-self-start`} disabled={busy}>Send confirmation links</button>
            </form>
          </details>}
        </section>
        <section className={panelClass}>
          <h2 className="text-xl font-semibold">{recovery ? "Reset your password" : "Change password"}</h2>
          <form className="grid max-w-md gap-4" onSubmit={changePassword}>
            {!recovery && <label className="space-y-1 text-sm font-semibold">
              <span>Current password</span><input type="password" name="currentPassword" autoComplete="current-password" required className={inputClass} />
            </label>}
            <label className="space-y-1 text-sm font-semibold">
              <span>New password</span><input type="password" name="password" autoComplete="new-password" minLength={12} required className={inputClass} />
            </label>
            <label className="space-y-1 text-sm font-semibold">
              <span>Confirm new password</span><input type="password" name="confirmation" autoComplete="new-password" minLength={12} required className={inputClass} />
            </label>
            <button className={`${buttonClass} justify-self-start`} disabled={busy}>Save password</button>
          </form>
        </section>
        <section className={panelClass}>
          <h2 className="text-xl font-semibold">Sessions</h2>
          {sessions.length === 0 && <p className="text-sm text-ink-2">No sessions to display.</p>}
          <ul className="divide-y divide-line">
            {sessions.map((session) => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-semibold">{session.is_current ? "Current session" : session.user_agent ?? "Unknown device"}</p>
                <p className="text-ink-3">Signed in {recentTime(session.created_at)}</p>
                {session.refreshed_at && <p className="text-ink-3">Last refreshed {recentTime(session.refreshed_at)}</p>}
              </div>
              {!session.is_current && <button className={secondaryButton} disabled={busy} onClick={() => revoke({ sessionId: session.id })}>Sign out</button>}
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button className={secondaryButton} disabled={busy} onClick={() => revoke({ scope: "others" })}>Sign out other devices</button>
            <button className={secondaryButton} disabled={busy} onClick={() => revoke({ scope: "global" }, true)}>Sign out all devices</button>
          </div>
        </section>
        <section className={panelClass}>
          <h2 className="text-xl font-semibold">Recent security activity</h2>
          {events.length === 0 && <p className="text-sm text-ink-2">No security activity recorded yet.</p>}
          <ul className="divide-y divide-line text-sm">
            {events.map((event) => <li className="flex flex-wrap justify-between gap-2 py-2" key={event.id}>
              <span className="capitalize">{event.kind.replaceAll("_", " ")}</span>
              <time dateTime={event.created_at} className="text-ink-3">{recentTime(event.created_at)}</time>
            </li>)}
          </ul>
        </section>
      </>}
    </div>
  );
}

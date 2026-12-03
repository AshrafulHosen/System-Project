import Link from "next/link";
import { requireDashboardRole } from "@/lib/security/dashboard";

export default async function AdminSecurityPage() {
  const { supabase } = await requireDashboardRole("admin");
  const { data, error } = await supabase.from("security_events")
    .select("id, user_id, kind, created_at").order("created_at", { ascending: false }).limit(100);
  const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" });

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-8">
      <Link href="/dashboard/admin" className="text-sm font-semibold text-navy">Admin dashboard</Link>
      <h1 className="mt-3 text-3xl font-bold text-ink">Security activity</h1>
      <p className="mt-2 text-sm text-ink-2">This session uses a verified administrator authenticator.</p>
      {error && <p role="alert" className="mt-4 text-danger">Security events are temporarily unavailable.</p>}
      {data?.length === 0 && <p className="mt-4 text-ink-2">No security events recorded yet.</p>}
      {Boolean(data?.length) && <ul className="mt-6 divide-y divide-line rounded-xl border border-line bg-white px-5 text-sm">
        {data?.map((event) => <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div>
            <p className="font-semibold capitalize">{String(event.kind).replaceAll("_", " ")}</p>
            {event.user_id && <p className="break-all text-ink-3">{event.user_id}</p>}
          </div>
          <time dateTime={event.created_at} className="text-ink-3">{time.format(new Date(event.created_at))}</time>
        </li>)}
      </ul>}
    </main>
  );
}

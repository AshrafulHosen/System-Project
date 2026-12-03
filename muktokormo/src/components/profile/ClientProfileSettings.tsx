"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { createClient } from "@/lib/supabase/client";
import ProfilePhotoUpload from "./ProfilePhotoUpload";

type ClientProfile = {
  name: string;
  companyName: string | null;
  industry: string | null;
  location: string | null;
  bio: string | null;
  avatarUrl: string | null;
};

const inputClass = "w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm text-ink";
const buttonClass = "rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy-ink disabled:opacity-50";

export default function ClientProfileSettings({ userId, profile, lang, onSaved }: {
  userId: string;
  profile: ClientProfile;
  lang: "en" | "bn";
  onSaved: () => Promise<void>;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [draft, setDraft] = useState<ClientProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const en = lang === "en";
  const fields = [
    { key: "name", label: en ? "Display name" : "প্রদর্শিত নাম" },
    { key: "companyName", label: en ? "Company name" : "প্রতিষ্ঠানের নাম" },
    { key: "industry", label: en ? "Industry" : "শিল্পখাত" },
    { key: "location", label: en ? "Location" : "অবস্থান" },
  ] as const;
  const missing = [
    ...fields.filter((field) => !profile[field.key]?.trim()).map((field) => field.label),
    ...(!profile.bio?.trim() ? [en ? "Company description" : "প্রতিষ্ঠানের বিবরণ"] : []),
    ...(!profile.avatarUrl ? [en ? "Profile photo" : "প্রোফাইল ছবি"] : []),
  ];
  const strength = Math.round((6 - missing.length) / 6 * 100);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const name = draft.name.trim();
    if (!name) {
      setNotice({ text: en ? "Enter a display name." : "প্রদর্শিত নাম লিখুন।", error: true });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.from("clients").update({
        display_name: name,
        company_name: draft.companyName?.trim() || null,
        industry: draft.industry?.trim() || null,
        location: draft.location?.trim() || null,
        company_bio: draft.bio?.trim() || null,
      }).eq("user_id", userId).select("id").maybeSingle();
      if (error || !data) throw new Error("Profile update failed.");
      await onSaved();
      setDraft(null);
      setNotice({ text: en ? "Profile details saved." : "প্রোফাইলের তথ্য সংরক্ষিত হয়েছে।" });
    } catch {
      setNotice({ text: en ? "Could not save your profile. Try again." : "প্রোফাইল সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label={en ? "My client profile" : "আমার ক্লায়েন্ট প্রোফাইল"}
      className="space-y-5 rounded-xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar key={profile.avatarUrl ?? "initials"} src={profile.avatarUrl} name={profile.name}
            className="h-16 w-16 rounded-xl text-lg" />
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold text-ink">{profile.name}</h2>
            {profile.companyName && <p className="break-words text-sm font-medium text-ink-2">{profile.companyName}</p>}
          </div>
        </div>
        {!draft && <button type="button" className={buttonClass} onClick={() => {
          setNotice(null);
          setDraft(profile);
        }}>{en ? "Edit profile" : "প্রোফাইল সম্পাদনা"}</button>}
      </div>
      {notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "text-sm text-danger" : "text-sm text-navy"}>
        {notice.text}
      </p>}

      {draft ? <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map(({ key, label }) => <label className="space-y-1 text-sm font-semibold text-ink" key={key}>
            <span className="block">{label}</span>
            <input name={key} value={draft[key] ?? ""} maxLength={255} required={key === "name"} disabled={saving}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} className={inputClass} />
          </label>)}
        </div>
        <label className="block space-y-1 text-sm font-semibold text-ink">
          <span className="block">{en ? "Company description" : "প্রতিষ্ঠানের বিবরণ"}</span>
          <textarea name="bio" value={draft.bio ?? ""} rows={4} maxLength={2000} disabled={saving}
            onChange={(event) => setDraft({ ...draft, bio: event.target.value })} className={inputClass} />
        </label>
        <div className="flex flex-wrap gap-3">
          <button className={buttonClass} disabled={saving}>{saving ? (en ? "Saving…" : "সংরক্ষণ হচ্ছে…") : (en ? "Save profile" : "প্রোফাইল সংরক্ষণ করুন")}</button>
          <button type="button" disabled={saving} onClick={() => { setDraft(null); setNotice(null); }}
            className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-ink">{en ? "Cancel" : "বাতিল"}</button>
        </div>
      </form> : <>
        {(profile.industry || profile.location) && <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {profile.industry && <div><dt className="font-semibold">{en ? "Industry" : "শিল্পখাত"}</dt><dd className="break-words text-ink-2">{profile.industry}</dd></div>}
          {profile.location && <div><dt className="font-semibold">{en ? "Location" : "অবস্থান"}</dt><dd className="break-words text-ink-2">{profile.location}</dd></div>}
        </dl>}
        {profile.bio && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-2">{profile.bio}</p>}
      </>}

      <details className="space-y-3">
        <summary className="cursor-pointer text-sm font-semibold text-navy">
          {profile.avatarUrl ? (en ? "Change profile photo" : "প্রোফাইল ছবি পরিবর্তন করুন")
            : (en ? "Add a profile photo" : "প্রোফাইল ছবি যোগ করুন")}
        </summary>
        <ProfilePhotoUpload initialUrl={profile.avatarUrl} onSaved={() => { void onSaved(); }} />
      </details>

      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-3 text-sm font-semibold">
          <span>{en ? "Profile completeness" : "প্রোফাইলের পূর্ণতা"}</span><span>{strength}%</span>
        </div>
        <progress max={100} value={strength} aria-label={en ? "Profile completeness" : "প্রোফাইলের পূর্ণতা"}
          className="block h-2 w-full accent-navy" />
        {missing.length > 0 && <p className="text-xs leading-relaxed text-ink-2">
          {en ? "Still to add" : "এখনো যোগ করতে হবে"} · {missing.join(" · ")}
        </p>}
      </div>
    </section>
  );
}

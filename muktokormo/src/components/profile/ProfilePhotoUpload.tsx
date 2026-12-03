"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { PROFILE_AVATAR_MAX_BYTES, PROFILE_AVATAR_TYPES } from "@/lib/profile-avatar";

export default function ProfilePhotoUpload({ initialUrl, onSaved }: {
  initialUrl: string | null;
  onSaved?: (url: string) => void;
}) {
  const [savedUrl, setSavedUrl] = useState(initialUrl);
  const [selected, setSelected] = useState<{ file: File; preview: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => { if (selected) URL.revokeObjectURL(selected.preview); };
  }, [selected]);

  async function upload() {
    if (!selected || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch("/api/account/avatar", { method: "POST", body: selected.file });
      const data = await response.json();
      if (!response.ok || !data.avatarUrl) throw new Error(data.error || "Could not save your photo.");
      setSavedUrl(data.avatarUrl);
      setSelected(null);
      if (input.current) input.current.value = "";
      setNotice({ text: "Profile photo saved." });
      onSaved?.(data.avatarUrl);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Could not save your photo.", error: true });
    } finally {
      setSaving(false);
    }
  }

  const src = selected?.preview ?? savedUrl;
  return (
    <section className="mb-5 space-y-3 rounded-lg border border-line bg-canvas p-4">
      <h2 className="text-sm font-semibold text-ink">Profile photo</h2>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar key={src ?? "initials"} src={src} name="Profile photo" className="h-20 w-20 rounded-xl text-lg" />
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-ink">
            Choose a photo
            <input ref={input} type="file" accept={PROFILE_AVATAR_TYPES.join(",")} disabled={saving}
              className="mt-1 block max-w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-brand-soft file:px-2.5 file:py-1.5 file:text-navy"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setNotice(null);
                if (!PROFILE_AVATAR_TYPES.includes(file.type) || file.size === 0 || file.size > PROFILE_AVATAR_MAX_BYTES) {
                  event.target.value = "";
                  setSelected(null);
                  setNotice({ text: "Choose a JPEG, PNG or WebP photo up to 4 MB.", error: true });
                  return;
                }
                setSelected({ file, preview: URL.createObjectURL(file) });
              }} />
          </label>
          <p className="text-xs text-ink-3">JPEG, PNG or WebP up to 4 MB. This photo is visible on your public profile.</p>
        </div>
      </div>
      {selected && <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={saving} onClick={upload}
          className="rounded-lg bg-navy px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">
          {saving ? "Saving photo…" : "Save photo"}
        </button>
      </div>}
      {notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "text-xs text-danger" : "text-xs text-navy"}>
        {notice.text}
      </p>}
    </section>
  );
}

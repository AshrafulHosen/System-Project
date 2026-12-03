"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { dashboardPathForRole, getAccountAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/client";
import ProfilePhotoUpload from "@/components/profile/ProfilePhotoUpload";
import { freelancerProfileDetails, profileDetailsFit, readFreelancerProfileDetails } from "@/lib/data/freelancer-profile";
import { CategoriesSkillsStep, ProfileInfoSteps, type ProfileFormState } from "./FreelancerSteps";
import OnboardingShell from "./OnboardingShell";

const DASHBOARD = "/dashboard/freelancer?tab=profile";

export default function FreelancerProfileEditor({ step }: { step: "profile" | "skills" }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [profile, setProfile] = useState<ProfileFormState | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isSkills = step === "skills";

  useEffect(() => {
    let cancelled = false;
    const loginUrl = `/login?next=${encodeURIComponent(`/signup?step=${step}`)}`;
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) {
        router.replace(loginUrl);
        return;
      }
      const access = await getAccountAccess(supabase);
      if (cancelled) return;
      if (!access) throw new Error("Profile access could not be verified.");
      if (access.status !== "active") {
        router.replace(access.status === "inactive" ? loginUrl : "/dashboard/settings/security");
        return;
      }
      if (access.role !== "freelancer") {
        router.replace(access.role ? dashboardPathForRole(access.role) : "/dashboard");
        return;
      }
      const { data, error } = await supabase.from("freelancers")
        .select("title, bio, hourly_rate, skills, avatar_url").eq("user_id", user.id).single();
      if (cancelled) return;
      if (error) throw error;

      setUserId(user.id);
      setAvatarUrl(data.avatar_url ?? null);
      setSkills(data.skills ?? []);
      setCategory(typeof user.user_metadata.freelancer_category === "string" ? user.user_metadata.freelancer_category : "");
      setProfile({
        title: data.title ?? "",
        intro: data.bio ?? "",
        hourlyRate: Number(data.hourly_rate ?? 1200),
        ...readFreelancerProfileDetails(user.user_metadata.freelancer_profile),
      });
    }
    void load().catch(() => {
      if (!cancelled) setError("Could not load your profile. Refresh the page to try again.");
    });
    return () => { cancelled = true; };
  }, [router, step, supabase]);

  async function save() {
    if (!profile || !userId || saving) return;
    const details = freelancerProfileDetails(profile);
    if (!isSkills && !profileDetailsFit(details)) {
      setError("Shorten your profile history or remove an entry before saving.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { data, error } = await supabase.from("freelancers").update(isSkills ? { skills } : {
        title: profile.title.trim() || null,
        bio: profile.intro.trim() || null,
        hourly_rate: profile.hourlyRate,
      }).eq("user_id", userId).select("id").single();
      if (error || !data) throw error ?? new Error("Profile was not updated.");
      const { error: detailsError } = await supabase.auth.updateUser({
        data: isSkills ? { freelancer_category: category } : { freelancer_profile: details },
      });
      if (detailsError) throw detailsError;
      router.replace(DASHBOARD);
    } catch {
      setError("Could not save all your changes. Try saving again.");
    } finally {
      setSaving(false);
    }
  }

  const title = isSkills ? "Edit your skills" : "Complete your profile";
  const back = () => router.push(DASHBOARD);
  return (
    <OnboardingShell title={title} subtitle="Keep your freelancer profile up to date."
      steps={[{ id: step, label: title, labelBn: "প্রোফাইল" }]} currentIndex={0}
      onBack={back} backLabel="Dashboard"
      headerRight={<Link href={DASHBOARD} className="text-sm font-semibold text-navy">Dashboard</Link>}>
      {error && <p role="alert" className="mb-4 rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
      {!profile && !error && <p role="status" className="text-sm text-ink-2">Loading your profile…</p>}
      {profile && (isSkills
        ? <CategoriesSkillsStep category={category} onCategoryChange={setCategory} skills={skills}
            onSkillsChange={setSkills} onBack={back} onNext={save} nextLabel="Save skills" isSaving={saving} />
        : <>
            <ProfilePhotoUpload initialUrl={avatarUrl} />
            <ProfileInfoSteps value={profile} onChange={setProfile} onBack={back}
              onFinish={save} isFinal isSaving={saving} />
          </>)}
    </OnboardingShell>
  );
}

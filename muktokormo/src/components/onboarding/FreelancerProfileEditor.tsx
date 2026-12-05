"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { dashboardPathForRole, getAccountAccess } from "@/lib/auth";
import { createClient } from "@/lib/supabase/client";
import ProfilePhotoUpload from "@/components/profile/ProfilePhotoUpload";
import { freelancerProfileDetails, profileDetailsFit, readFreelancerProfileDetails, validPortfolioLinks } from "@/lib/data/freelancer-profile";
import { isMissingDatabaseFeature } from "@/lib/data/postgrest";
import { CategoriesSkillsStep, ProfileInfoSteps, type ProfileFormState } from "./FreelancerSteps";
import OnboardingShell from "./OnboardingShell";

const DASHBOARD = "/dashboard/freelancer?tab=profile";
const PROFILE_FIELDS = "title,bio,hourly_rate,skills,avatar_url,available";
type ProfileRow = {
  title: string | null;
  bio: string | null;
  hourly_rate: number | null;
  skills: string[] | null;
  avatar_url: string | null;
  available: boolean | null;
  experience_level?: string | null;
  portfolio_urls?: string[];
};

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
  const [availability, setAvailability] = useState(true);
  const [experience, setExperience] = useState("");
  const [publishPortfolio, setPublishPortfolio] = useState(false);
  const [publicProfileFieldsAvailable, setPublicProfileFieldsAvailable] = useState(false);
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
      let response = await supabase.from("freelancers")
        .select(`${PROFILE_FIELDS},experience_level,portfolio_urls`).eq("user_id", user.id).single();
      const fieldsAvailable = !isMissingDatabaseFeature(response.error);
      if (!fieldsAvailable) {
        response = await supabase.from("freelancers").select(PROFILE_FIELDS).eq("user_id", user.id).single();
      }
      if (cancelled) return;
      if (response.error) throw response.error;
      const data = response.data as ProfileRow;

      setPublicProfileFieldsAvailable(fieldsAvailable);
      setUserId(user.id);
      setAvatarUrl(data.avatar_url ?? null);
      setSkills(data.skills ?? []);
      setAvailability(data.available ?? true);
      setExperience(data.experience_level ?? "");
      setPublishPortfolio(Boolean(data.portfolio_urls?.length));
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
    const links = validPortfolioLinks(details.portfolioUrls.filter((url) => url.trim()));
    if (!isSkills && publishPortfolio && (links.length > 8 || links.some((url) => url.length > 500)
      || links.length !== details.portfolioUrls.filter((url) => url.trim()).length)) {
      setError("Enter up to eight valid HTTP or HTTPS portfolio links of up to 500 characters each.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { data, error } = await supabase.from("freelancers").update(isSkills ? { skills } : {
        title: profile.title.trim() || null,
        bio: profile.intro.trim() || null,
        hourly_rate: profile.hourlyRate,
        available: availability,
        ...(publicProfileFieldsAvailable ? {
          experience_level: experience || null,
          portfolio_urls: publishPortfolio ? links : [],
        } : {}),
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
            <div className="my-4 grid gap-3 rounded-lg border border-line p-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={availability} onChange={(event) => setAvailability(event.target.checked)} />
                Available for new work
              </label>
              {publicProfileFieldsAvailable && <label>
                Experience
                <select value={experience} onChange={(event) => setExperience(event.target.value)} className="ml-2 rounded border border-line p-1">
                  <option value="">Select experience</option>
                  <option>Entry Level</option><option>Intermediate</option><option>Expert</option>
                </select>
              </label>}
              {publicProfileFieldsAvailable && <label className="flex items-center gap-2">
                <input type="checkbox" checked={publishPortfolio} onChange={(event) => setPublishPortfolio(event.target.checked)} />
                Show my portfolio links on my public profile
              </label>}
            </div>
            <ProfileInfoSteps value={profile} onChange={setProfile} onBack={back}
              onFinish={save} isFinal isSaving={saving} />
          </>)}
    </OnboardingShell>
  );
}

import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { validPortfolioLinks, type ProfileDetails } from "@/lib/data/freelancer-profile";
import { formatBdt } from "@/lib/format";

export default function FreelancerProfileSummary({ name, avatarUrl, title, bio, hourlyRate, skills, details, lang }: {
  name: string;
  avatarUrl: string | null;
  title: string | null;
  bio: string | null;
  hourlyRate: number | null;
  skills: string[];
  details: ProfileDetails | null;
  lang: "en" | "bn";
}) {
  const en = lang === "en";
  const employment = details?.employment.filter((entry) => entry.company.trim() || entry.title.trim()) ?? [];
  const education = details?.education.filter((entry) => entry.school.trim() || entry.degree.trim() || entry.field.trim()) ?? [];
  const languages = details?.languages.filter((entry) => entry.name.trim()) ?? [];
  const links = validPortfolioLinks(details?.portfolioUrls ?? []);

  return (
    <section aria-label={en ? "My profile" : "আমার প্রোফাইল"} className="space-y-5 rounded-xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar key={avatarUrl ?? "initials"} src={avatarUrl} name={name} className="h-16 w-16 rounded-xl text-lg" />
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold text-ink">{name}</h2>
            {title && <p className="break-words text-sm font-medium text-ink-2">{title}</p>}
            {hourlyRate !== null && <p className="mt-1 text-sm text-ink-2">{formatBdt(hourlyRate)} {en ? "/ hour" : "/ ঘণ্টা"}</p>}
          </div>
        </div>
        <Link href="/signup?step=profile" className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-subtle">
          {en ? "Edit profile" : "প্রোফাইল সম্পাদনা"}
        </Link>
      </div>
      {bio && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-2">{bio}</p>}
      {skills.length > 0 && <section className="space-y-2">
        <div className="flex items-center gap-4">
          <h3 className="text-sm font-semibold">{en ? "Skills" : "দক্ষতা"}</h3>
          <Link href="/signup?step=skills" className="text-xs font-semibold text-brand">{en ? "Edit skills" : "দক্ষতা সম্পাদনা"}</Link>
        </div>
        <ul className="flex flex-wrap gap-2">
          {skills.map((skill) => <li key={skill} className="rounded-md bg-brand-soft px-2.5 py-1 text-xs text-navy">{skill}</li>)}
        </ul>
      </section>}
      <div className="grid gap-5 sm:grid-cols-2">
        {employment.length > 0 && <section className="space-y-2">
          <h3 className="text-sm font-semibold">{en ? "Employment history" : "কর্মজীবনের ইতিহাস"}</h3>
          <ul className="space-y-2 text-sm text-ink-2">
            {employment.map((entry) => <li key={entry.id} className="min-w-0 break-words">
              <p className="font-medium">{[entry.title, entry.company].filter(Boolean).join(" · ")}</p>
              <p className="text-xs text-ink-3">{[entry.start, entry.end].filter(Boolean).join(" – ")}</p>
              {entry.description && <p className="whitespace-pre-wrap">{entry.description}</p>}
            </li>)}
          </ul>
        </section>}
        {education.length > 0 && <section className="space-y-2">
          <h3 className="text-sm font-semibold">{en ? "Education" : "শিক্ষা"}</h3>
          <ul className="space-y-2 text-sm text-ink-2">
            {education.map((entry) => <li key={entry.id} className="min-w-0 break-words">
              <p className="font-medium">{[entry.degree, entry.field].filter(Boolean).join(" · ")}</p>
              <p>{entry.school}</p>
              <p className="text-xs text-ink-3">{[entry.start, entry.end].filter(Boolean).join(" – ")}</p>
            </li>)}
          </ul>
        </section>}
        {languages.length > 0 && <section className="space-y-2">
          <h3 className="text-sm font-semibold">{en ? "Languages" : "ভাষা"}</h3>
          <ul className="space-y-1 text-sm text-ink-2">
            {languages.map((language) => <li key={language.id} className="break-words">{language.name} · {language.proficiency}</li>)}
          </ul>
        </section>}
        {links.length > 0 && <section className="space-y-2">
          <h3 className="text-sm font-semibold">{en ? "Portfolio" : "পোর্টফোলিও"}</h3>
          <ul className="space-y-1 text-sm">
            {Array.from(new Set(links)).map((url) => <li key={url} className="break-all">
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{url}</a>
            </li>)}
          </ul>
        </section>}
      </div>
    </section>
  );
}

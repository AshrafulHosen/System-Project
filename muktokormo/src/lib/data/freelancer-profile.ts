import type { ProfileFormState } from "@/components/onboarding/FreelancerSteps";

export type ProfileDetails = Pick<ProfileFormState, "employment" | "education" | "languages" | "portfolioUrls">;

export function freelancerProfileDetails(profile: ProfileFormState): ProfileDetails {
  const { employment, education, languages, portfolioUrls } = profile;
  return { employment, education, languages, portfolioUrls };
}

export function profileDetailsFit(details: ProfileDetails) {
  // Auth includes user metadata in its session token.
  return new TextEncoder().encode(JSON.stringify(details)).length <= 3000;
}

export function readFreelancerProfileDetails(value: unknown): ProfileDetails {
  const details = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const entries = <T>(key: string, fields: string[]) => {
    const list: unknown = details[key];
    return Array.isArray(list) ? list.filter((entry: unknown): entry is T =>
      !!entry && typeof entry === "object" &&
      fields.every((field) => typeof (entry as Record<string, unknown>)[field] === "string")) : [];
  };

  return {
    employment: entries("employment", ["id", "company", "title", "start", "end", "description"]),
    education: entries("education", ["id", "school", "degree", "field", "start", "end"]),
    languages: Array.isArray(details.languages)
      ? entries("languages", ["id", "name", "proficiency"])
      : [{ id: "lang-en", name: "English", proficiency: "Fluent" }],
    portfolioUrls: Array.isArray(details.portfolioUrls) ? details.portfolioUrls.filter((url) => typeof url === "string") : [],
  };
}

export function validPortfolioLinks(urls: string[]) {
  return urls.flatMap((value) => {
    try {
      const url = new URL(value.trim());
      return ["https:", "http:"].includes(url.protocol) ? [url.href] : [];
    } catch {
      return [];
    }
  });
}

"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import Navbar from "@/components/Navbar";
import FreelancerDirectory from "@/components/FreelancerDirectory";
import Footer from "@/components/Footer";

function FindTalentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";

  const [lang, setLang] = useState<"en" | "bn">("en");
  const [searchQuery, setSearchQuery] = useState(urlQuery);

  // Sync when navigating between /find-talent?q=... links via Navbar
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setSearchQuery(urlQuery);
  }

  const en = lang === "en";

  return (
    <div className="min-h-screen bg-canvas font-sans text-ink flex flex-col">
      <Navbar
        onOpenPostJob={() => router.push("/post-job")}
        lang={lang}
        onToggleLang={() => setLang((prev) => (prev === "en" ? "bn" : "en"))}
        searchQuery=""
        onSearchChange={() => {}}
        onTalentSearchChange={setSearchQuery}
      />

      <main className="flex-1">
        <div className="mk-container pt-6">
          <nav aria-label="Breadcrumb" className="text-[13px] text-ink-4">
            <Link href="/" className="hover:text-ink">
              {en ? "Home" : "হোম"}
            </Link>
            <span className="mx-2" aria-hidden="true">/</span>
            <span className="text-ink" aria-current="page">
              {en ? "Find Talent" : "ট্যালেন্ট খুঁজুন"}
            </span>
          </nav>
        </div>

        <FreelancerDirectory
          lang={lang}
          onHireDirect={(freelancerName) =>
            router.push(freelancerName ? `/post-job?invite=${encodeURIComponent(freelancerName)}` : "/post-job")
          }
          externalSearchQuery={searchQuery}
          onExternalSearchChange={setSearchQuery}
        />
      </main>

      <Footer lang={lang} />
    </div>
  );
}

export default function FindTalentPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <FindTalentContent />
    </Suspense>
  );
}

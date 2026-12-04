import type { Metadata } from "next";
import { Suspense } from "react";
import { unstable_cache } from "next/cache";
import { getSiteUrl } from "@/lib/site-url";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { HOMEPAGE_HERO_SETTING_KEYS, getHomepageHeroSettings } from "@/lib/homepage-hero";
import { MarketingSection } from "@/components/footers";
import { HomepageHeroRingSkeleton, HomepageHeroShell } from "@/components/homepage/HomepageHero";
import { AldrivaWordmark } from "@/components/homepage/AldrivaWordmark";
import HomepageHeroCards from "@/app/HomepageHeroCards";
import HomepageBelowHero from "@/app/HomepageBelowHero";

const siteUrl = getSiteUrl();

const getCachedHeroSettings = unstable_cache(
  async () => {
    try {
      const admin = createSupabaseAdmin();
      const { data } = await admin.from("platform_settings").select("key, value").in("key", HOMEPAGE_HERO_SETTING_KEYS);
      return getHomepageHeroSettings(data);
    } catch {
      return getHomepageHeroSettings(null);
    }
  },
  ["homepage-hero-settings"],
  { revalidate: 300 }
);

export async function generateMetadata(): Promise<Metadata> {
  const hero = await getCachedHeroSettings();
  return {
    metadataBase: new URL(siteUrl),
    title: hero.seoTitle,
    description: hero.seoDescription,
    alternates: { canonical: "/" },
    openGraph: {
      title: hero.seoTitle,
      description: hero.seoDescription,
      url: "/",
      siteName: "Aldriva",
      type: "website",
      images: [{ url: hero.seoOgImageUrl, width: 1200, height: 630, alt: hero.seoTitle }],
    },
    twitter: { card: "summary_large_image", title: hero.seoTitle, description: hero.seoDescription, images: [hero.seoOgImageUrl] },
  };
}

export default function HomePage() {
  return (
    <MarketingSection>
      <main className="min-h-screen bg-white text-zinc-950">
        <HomepageHeroShell wordmark={<AldrivaWordmark />}>
          <Suspense fallback={<HomepageHeroRingSkeleton />}>
            <HomepageHeroCards />
          </Suspense>
        </HomepageHeroShell>
        <Suspense fallback={<div aria-hidden="true" className="min-h-[40vh]" />}>
          <HomepageBelowHero />
        </Suspense>
      </main>
    </MarketingSection>
  );
}

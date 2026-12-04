import Link from "next/link";
import { unstable_cache } from "next/cache";
import { getTranslations, getLocale } from 'next-intl/server';
import EventCard from "@/components/EventCard";
import { supabase } from "@/lib/supabase";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import FeaturedSlider, { type FeaturedSliderItem } from "@/components/FeaturedSlider";
import HomepageTestimonials from "@/components/HomepageTestimonials";
import HomepageSponsors from "@/components/HomepageSponsors";
import { Gallery4, type Gallery4Item } from "@/components/ui/gallery4";
import TrustBar from "@/components/public/TrustBar";
import CategoryGrid from "@/components/CategoryGrid";
import { getCategoryChips } from "@/lib/category-chips";

// ---------------------------------------------------------------------------
// Cached data fetchers – 5-minute TTL for admin-managed content
// ---------------------------------------------------------------------------

/** Testimonials + platform reviews. */
const getCachedTestimonials = unstable_cache(
  async () => {
    const supabaseAdmin = createSupabaseAdmin();
    const [testimonialsResult, platformReviewsResult] = await Promise.all([
      supabaseAdmin
        .from("homepage_testimonials")
        .select("id, name, role, photo_url, quote, position")
        .eq("is_visible", true)
        .order("position", { ascending: true })
        .then(({ data, error }) => (error ? [] : data ?? [])),
      supabaseAdmin
        .from("reviews")
        .select("id, rating, title, review, created_at, user_id")
        .eq("review_type", "platform")
        .eq("is_approved", true)
        .order("created_at", { ascending: false })
        .limit(6)
        .then(async ({ data, error }) => {
          if (error) return [];
          const userIds = Array.from(
            new Set((data ?? []).map((r) => r.user_id).filter(Boolean))
          );
          const { data: profiles } = userIds.length
            ? await supabaseAdmin
                .from("profiles")
                .select("id, display_name, avatar_url, profile_photo")
                .in("id", userIds)
            : { data: [] };
          const profileById = new Map(
            (profiles ?? []).map((profile) => [profile.id, profile])
          );

          return (data ?? []).map((r) => {
            const profile = r.user_id ? profileById.get(r.user_id) : null;
            return {
              id: r.id,
              name: profile?.display_name || "Anonymous",
              role: `Platform Reviewer (${r.rating} ★)`,
              photo_url: profile?.avatar_url || profile?.profile_photo || "",
              quote: r.title ? `"${r.title}" — ${r.review ?? ""}` : (r.review ?? ""),
              position: 0,
            };
          });
        }),
    ]);
    return [...platformReviewsResult, ...testimonialsResult].slice(0, 6);
  },
  ["homepage-testimonials"],
  { revalidate: 300 }
);

/** Sponsors. */
const getCachedSponsors = unstable_cache(
  async () => {
    const supabaseAdmin = createSupabaseAdmin();
    const { data, error } = await supabaseAdmin
      .from("homepage_sponsors")
      .select("id, name, logo_url, website_url, position")
      .eq("is_visible", true)
      .order("position", { ascending: true });
    return error ? [] : data ?? [];
  },
  ["homepage-sponsors"],
  { revalidate: 300 }
);

/** Platform stats (event/fundraiser/organizer counts). */
const getCachedPlatformStats = unstable_cache(
  async () => {
    const [{ count: totalEvents }, { count: totalFundraisers }, { count: totalOrganizers }] =
      await Promise.all([
        supabase.from("events").select("id", { count: "exact", head: true }).eq("visibility", "public").eq("status", "approved"),
        supabase.from("fundraisers").select("id", { count: "exact", head: true }),
        supabase.from("organizers").select("id", { count: "exact", head: true }).eq("visibility", "public"),
      ]);
    return { totalEvents: totalEvents ?? 0, totalFundraisers: totalFundraisers ?? 0, totalOrganizers: totalOrganizers ?? 0 };
  },
  ["homepage-platform-stats"],
  { revalidate: 300 }
);


const FUNDRAISER_FALLBACK_IMAGE =
  "https://images.unsplash.com/photo-1532629345422-7515f3d16bb6?w=1080&auto=format&fit=crop";

function fundraiserImage(src: string | null | undefined) {
  if (!src?.startsWith("http")) return FUNDRAISER_FALLBACK_IMAGE;
  if (src.includes("youtube.com") || src.includes("google.com/imgres")) {
    return FUNDRAISER_FALLBACK_IMAGE;
  }
  if (/\.(mp4|mov|webm)(\?|$)/i.test(src)) return FUNDRAISER_FALLBACK_IMAGE;

  return src;
}

export default async function HomepageBelowHero() {
  const locale = await getLocale();
  const tHomepage = await getTranslations('Homepage');
  const tCommon = await getTranslations('Common');
  const tEvents = await getTranslations('Events');
  // Homepage category strip (same data and component as before).
  const categories = await getCategoryChips();

  // 3. Featured events (live data, max 60-s page cache)
  let featuredEvents: any[] = [];
  try {
    const { data, error } = await supabase
      .from("events")
      .select("id, title, slug, date:event_date, location:city, image_url:banner, category")
      .eq("is_homepage_featured", true)
      .is("deleted_at", null)
      .order("homepage_position", { ascending: true })
      .limit(6);

    if (error) {
      const { data: fallback } = await supabase
        .from("events")
        .select("id, title, slug, date:event_date, location:city, image_url:banner, category")
        .eq("is_homepage_featured", true)
        .is("deleted_at", null)
        .limit(6);
      featuredEvents = fallback ?? [];
    } else {
      featuredEvents = data ?? [];
    }
  } catch (err) {
    console.error("Failed to query featured events", err);
  }

  // 4. Featured fundraisers (live data)
  let featuredFundraisers: any[] = [];
  try {
    const { data, error } = await supabase
      .from("fundraisers")
      .select("id, title, slug, goal_amount:goal, raised_amount:raised, image_url:banner, category")
      .eq("is_homepage_featured", true)
      .is("deleted_at", null)
      .order("homepage_position", { ascending: true })
      .limit(6);

    if (error) {
      const { data: fallback } = await supabase
        .from("fundraisers")
        .select("id, title, slug, goal_amount:goal, raised_amount:raised, image_url:banner, category")
        .eq("is_homepage_featured", true)
        .is("deleted_at", null)
        .limit(6);
      featuredFundraisers = fallback ?? [];
    } else {
      featuredFundraisers = data ?? [];
    }
  } catch (err) {
    console.error("Failed to query featured fundraisers", err);
  }

  // 5. Fallbacks for slider + cached admin data + below-fold data — all in parallel
  const [
    featuredSliderEvents,
    featuredSliderFundraisers,
    combinedTestimonials,
    sponsorsResult,
    { totalEvents, totalFundraisers, totalOrganizers },
    rawEventsResult,
    fundraisersResult,
  ] = await Promise.all([
    featuredEvents.length >= 2
      ? Promise.resolve(featuredEvents)
      : supabase
          .from("events")
          .select("id, title, slug, date:event_date, location:city, image_url:banner, category")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(5)
          .then(({ data }) => data ?? []),
    featuredFundraisers.length >= 2
      ? Promise.resolve(featuredFundraisers)
      : supabase
          .from("fundraisers")
          .select("id, title, slug, goal_amount:goal, raised_amount:raised, image_url:banner, category")
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .limit(5)
          .then(({ data }) => data ?? []),
    // Admin data — served from 5-min cache
    getCachedTestimonials(),
    getCachedSponsors(),
    getCachedPlatformStats(),
    // Below-fold data fetching
    supabase
      .from("events")
      .select("id, title, slug, event_date, city, venue, banner, visibility, status")
      .eq("visibility", "public")
      .eq("status", "approved")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(12)
      .then(({ data }) => data ?? []),
    supabase
      .from("fundraisers")
      .select("id, title, slug, goal, raised, banner, category")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(3)
      .then(({ data }) => data ?? []),
  ]);

  // Combine featured events + fundraisers for the FeaturedSlider component
  const combinedFeaturedItems: FeaturedSliderItem[] = [
    ...featuredSliderEvents.map((e: any) => ({
      type: "event" as const,
      id: e.id,
      title: e.title,
      slug: e.slug,
      date: e.date,
      location: e.location,
      image_url: e.image_url,
      category: e.category,
    })),
    ...featuredSliderFundraisers.map((f: any) => ({
      type: "fundraiser" as const,
      id: f.id,
      title: f.title,
      slug: f.slug,
      goal_amount: f.goal_amount,
      raised_amount: f.raised_amount,
      image_url: f.image_url,
    })),
  ];

  let showStatsStrip = false;
  try {
    const { data, error } = await createSupabaseAdmin().from("platform_settings").select("value")
      .eq("key", "homepage_show_stats_strip").maybeSingle();
    showStatsStrip = !error && data?.value?.trim().toLowerCase() === "true";
  } catch {
    showStatsStrip = false;
  }

  const trustStats = [
    { label: tHomepage('liveEvents'), value: `${totalEvents}+` },
    { label: tHomepage('activeCampaigns'), value: `${totalFundraisers}+` },
    { label: tHomepage('organizations'), value: `${totalOrganizers}+` },
    { label: tHomepage('secureCheckout'), value: "Stripe" },
  ];

  // Deduplicate events grid
  const seen = new Set<string>();
  const events = rawEventsResult
    .filter((ev) => { if (seen.has(ev.id)) return false; seen.add(ev.id); return true; })
    .slice(0, 6);

  function moneyLocalized(value: number | null | undefined) {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(value ?? 0));
  }
  const fundraiserGalleryItems: Gallery4Item[] = fundraisersResult.map((fundraiser) => ({
    id: fundraiser.id,
    title: fundraiser.title,
    description: `${moneyLocalized(fundraiser.raised)} raised of ${moneyLocalized(fundraiser.goal)} goal`,
    href: `/fundraisers/${fundraiser.slug}`,
    image: fundraiserImage(fundraiser.banner),
    cta: tCommon('viewAll'),
  }));


  // Home is a public marketing surface → full marketing footer. Wrapped at
  // the page level (the root layout renders no footer by design).
  return (
    <>
      <section className="bg-white px-3 pt-3 sm:px-6 sm:pt-6 lg:px-8">
        <CategoryGrid categories={categories} />
      </section>

      {showStatsStrip && <TrustBar stats={trustStats} />}

      <section className="bg-white py-7 sm:py-10">
        <div className="mx-auto mb-3 flex max-w-7xl items-center justify-between px-3 sm:mb-5 sm:px-6 lg:px-8">
          <p className="text-xs font-black uppercase tracking-widest text-orange-600 sm:text-xs">
            {tHomepage('featuredThisWeek')}
          </p>
        </div>
        <FeaturedSlider items={combinedFeaturedItems} />
      </section>

      <HomepageTestimonials testimonials={combinedTestimonials} />

      {/* ── TASK 1 — Events grid (deduplicated, max 6) ─────────────────────────── */}
      <section className="mx-auto max-w-7xl bg-white px-3 py-8 sm:px-6 sm:py-16 lg:px-8">
        <div className="mb-5 flex flex-col justify-between gap-2 sm:mb-8 sm:flex-row sm:items-end sm:gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-orange-600 sm:text-sm">{tEvents('title')}</p>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-zinc-950 sm:mt-2 sm:text-4xl">{tHomepage('discoverEvents')}</h2>
          </div>
          <Link href="/events" className="text-xs font-black text-orange-600 hover:text-orange-700 sm:text-sm">
            {tHomepage('viewAllEvents')}
          </Link>
        </div>

        {events.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
            {events.map((event) => (
              <EventCard
                key={event.id}
                slug={event.slug}
                title={event.title}
                date={
                  event.event_date
                    ? new Date(event.event_date).toLocaleDateString(locale as any, {
                        weekday: "short", month: "short", day: "numeric",
                      } as any)
                    : tHomepage('dateTBA')
                }
                eventDate={event.event_date}
                location={event.city || event.venue || tHomepage('locationTBA')}
                image={
                  event.banner ||
                  "https://images.unsplash.com/photo-1501386761578-eac5c94b800a?q=80&w=1200&auto=format&fit=crop"
                }
                variant="homepage"
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 p-10 text-center">
            <h3 className="text-2xl font-black">{tHomepage('noEventsYet')}</h3>
            <Link href="/dashboard/events/new" className="mt-4 inline-block rounded-xl bg-orange-600 px-5 py-3 font-black text-white">
              {tHomepage('createFirstEvent')}
            </Link>
          </div>
        )}
      </section>

      <Gallery4
        eyebrow={tHomepage('fundraising')}
        title={tHomepage('crowdfundingTitle')}
        description={tHomepage('crowdfundingDescription')}
        items={fundraiserGalleryItems}
      />

      <HomepageSponsors sponsors={sponsorsResult} />

    </>
  );
}

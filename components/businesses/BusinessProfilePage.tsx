import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";
import ArticleCard from "@/components/ArticleCard";
import { BusinessProfileActionBar } from "@/components/businesses/BusinessProfileActionBar";
import { BusinessProfileGallery } from "@/components/businesses/BusinessProfileGallery";
import { BusinessProfileHours } from "@/components/businesses/BusinessProfileHours";
import { BusinessProfileSocialLinks } from "@/components/businesses/BusinessProfileSocialLinks";
import { BusinessProfileOfferingsSection } from "@/components/businesses/BusinessProfileOfferingsSection";
import { getBusinessProfileOfferings } from "@/lib/business-profile-offerings";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServer } from "@/lib/supabase-server";
import { buildBusinessProfileActions, getBusinessShareImage, validateBusinessTags } from "@/lib/business-profile-rules.mjs";
import { formatBusinessTime, getBusinessDayKey, getBusinessOpeningStatus, isValidBusinessTimezone, parseBusinessGallery, parseBusinessOpeningHours, parseBusinessSocialLinks } from "@/lib/business-profile-details.mjs";
import { resolveRentalVehicleLocation } from "@/lib/rental-public-vehicles.mjs";
import { getCatalogHiddenParams } from "@/lib/catalog-search-rules.mjs";
import { safeImageSrc } from "@/lib/image-url";
import { compactJsonLd, jsonLdScriptValue } from "@/lib/structured-data";
import { getSiteUrl } from "@/lib/site-url";

type Params = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function getBusinessBySlug(slug: string) {
  await connection();
  const adminClient = createSupabaseAdmin();
  const userClient = await createSupabaseServer();
  const { data: business } = await adminClient
    .from("businesses")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (!business) return null;

  const { data: ownerProfile } = await adminClient
    .from("profiles")
    .select("display_name")
    .eq("id", business.owner_id)
    .maybeSingle();
  const { data: { user } } = await userClient.auth.getUser();

  let isAuthorized = false;
  if (user?.id === business.owner_id) {
    isAuthorized = true;
  } else if (user) {
    const { data: profile } = await userClient
      .from("profiles")
      .select("role, status")
      .eq("id", user.id)
      .single();
    isAuthorized = profile?.role === "admin" && profile?.status === "active";
  }

  const { data: articles } = await adminClient
    .from("articles")
    .select("*")
    .eq("business_id", business.id)
    .eq("status", "published")
    .eq("visibility", "public")
    .order("published_at", { ascending: false });

  const safeHeroImage = safeImageSrc(typeof business.hero_image === "string" ? business.hero_image : null);
  const safeLogo = safeImageSrc(typeof business.logo === "string" ? business.logo : null);
  const tagResult = validateBusinessTags(business.tags);
  const timezone = typeof business.timezone === "string" && isValidBusinessTimezone(business.timezone)
    ? business.timezone
    : null;

  // Keep service-role-only columns on the server. Only return fields intended for the public profile.
  const publicBusiness = {
    id: business.id,
    slug: business.slug,
    name: business.name,
    description: typeof business.description === "string" ? business.description : "",
    industry: business.industry,
    category: business.category,
    hero_image: safeHeroImage,
    logo: safeLogo,
    tags: tagResult.valid ? tagResult.tags : [],
    opening_hours: parseBusinessOpeningHours(business.opening_hours),
    timezone,
    gallery: parseBusinessGallery(business.gallery),
    social_links: parseBusinessSocialLinks(business.social_links),
    website: typeof business.website === "string" ? business.website : null,
    phone: typeof business.phone === "string" ? business.phone : null,
    email: typeof business.email === "string" ? business.email : null,
    city: typeof business.city === "string" ? business.city : null,
    state: typeof business.state === "string" ? business.state : null,
    country: typeof business.country === "string" ? business.country : null,
  };

  return {
    business: publicBusiness,
    businessId: business.id,
    organizerId: typeof business.organizer_id === "string" ? business.organizer_id : null,
    ownerProfile,
    isAuthorized,
    previewStatus: isAuthorized ? business.status : null,
    isRestricted: business.status !== "active",
    isFlagged: business.is_flagged === true,
    articles: articles || [],
  };
}

export async function getBusinessProfileMetadata(slug: string): Promise<Metadata> {
  await connection();
  const adminClient = createSupabaseAdmin();
  const { data: business } = await adminClient
    .from("businesses")
    .select("name, slug, description, seo_title, seo_description, hero_image, logo")
    .eq("slug", slug)
    .maybeSingle();

  if (!business) return { title: "Business Details — Aldriva" };

  const siteUrl = getSiteUrl();
  const title = business.seo_title || business.name + " — Aldriva Directory";
  const description = business.seo_description || (business.description || "").slice(0, 160);
  const shareImage = getBusinessShareImage(
    safeImageSrc(typeof business.hero_image === "string" ? business.hero_image : null),
    safeImageSrc(typeof business.logo === "string" ? business.logo : null),
  );
  return {
    title: business.name + " — Aldriva Directory",
    description,
    alternates: { canonical: siteUrl + "/businesses/" + business.slug },
    openGraph: {
      title,
      description,
      url: siteUrl + "/businesses/" + business.slug,
      images: shareImage ? [{ url: shareImage }] : [],
    },
  };
}

export async function BusinessProfilePage({ params, searchParams }: Params) {
  const [{ slug }, catalogSearchParams] = await Promise.all([params, searchParams]);
  const result = await getBusinessBySlug(slug);
  if (!result || ((result.isRestricted || result.isFlagged) && !result.isAuthorized)) notFound();

  const { business, ownerProfile, isAuthorized, previewStatus, isRestricted, isFlagged, articles } = result;
  const t = await getTranslations("BusinessProfile");
  const locale = await getLocale();
  const dayLabels = {
    mon: t("hours.days.mon"), tue: t("hours.days.tue"), wed: t("hours.days.wed"),
    thu: t("hours.days.thu"), fri: t("hours.days.fri"), sat: t("hours.days.sat"), sun: t("hours.days.sun"),
  };
  const directoryHref = locale === "en" ? "/businesses" : "/" + locale + "/businesses";
  const businessCity = resolveRentalVehicleLocation(null, null, business);
  const actions = buildBusinessProfileActions({ ...business, address: null, city: businessCity, state: null, country: null });
  const offerings = await getBusinessProfileOfferings({
    businessId: result.businessId,
    businessSlug: business.slug,
    organizerId: result.organizerId,
    locale,
    contactActions: actions,
    enquiryMessage: (name) => t("offerings.enquireMessage", { name }),
    businessLocation: { city: business.city, state: business.state, country: business.country },
    searchParams: catalogSearchParams,
    catalogPath: `${locale === "en" ? "" : `/${locale}`}/businesses/${encodeURIComponent(business.slug)}`,
    businessTimezone: business.timezone,
  });
  const websiteAction = actions.find((action) => action.kind === "website");
  const shareImage = getBusinessShareImage(business.hero_image, business.logo);
  const heroImage = business.hero_image;
  const logo = business.logo;
  const tags = business.tags;
  const openingHours = business.opening_hours;
  const validTimezone = typeof business.timezone === "string" && isValidBusinessTimezone(business.timezone);
  const openingStatus = openingHours && validTimezone
    ? getBusinessOpeningStatus(openingHours, business.timezone)
    : null;
  let openingStatusLabel = "";
  if (openingStatus?.isOpen24Hours) {
    openingStatusLabel = t("hours.open24");
  } else if (openingStatus?.isOpen) {
    openingStatusLabel = t("hours.statusOpen");
  } else if (openingStatus) {
    openingStatusLabel = t("hours.statusClosed");
  }
  const today = validTimezone ? getBusinessDayKey(new Date(), business.timezone) : null;
  const gallery = business.gallery ?? [];
  const socialLinks = business.social_links ?? {};
  const jsonLd = compactJsonLd({
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: business.name,
    description: business.description,
    image: shareImage || undefined,
    telephone: business.phone || undefined,
    email: business.email || undefined,
    url: websiteAction?.href || getSiteUrl() + "/businesses/" + business.slug,
    address: businessCity ? {
      "@type": "PostalAddress",
      addressLocality: businessCity,
    } : undefined,
  });
  const directionsAction = actions.find((action) => action.kind === "directions");
  const hasContactDetails = Boolean(business.phone || business.email);
  const hasOwner = Boolean(ownerProfile?.display_name);
  const hasContactSection = hasContactDetails || Boolean(businessCity) || hasOwner;
  const hasProfileContent = Boolean(business.description.trim() || (openingHours && Object.keys(openingHours).length > 0) || gallery.length || Object.keys(socialLinks).length);
  const hasAsideContent = hasContactSection;

  return (
    <>
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScriptValue(jsonLd) }} />}
      <main className="mx-auto max-w-[1080px] px-4 pt-5 pb-[calc(9rem_+_env(safe-area-inset-bottom))] sm:px-6 md:pt-8 md:pb-12">
        <Link href={directoryHref} className="inline-flex min-h-11 items-center text-sm font-semibold text-zinc-600 hover:text-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600">
          <span aria-hidden="true" className="mr-2">←</span>{t("backToDirectory")}
        </Link>

        {isAuthorized && (isRestricted || isFlagged) && (
          <div role="status" className="mt-5 border-l-4 border-orange-700 bg-orange-50 px-4 py-3 text-sm leading-relaxed text-zinc-800">
            <strong className="font-bold">{t("previewMode")}</strong>{" "}
            {isRestricted && previewStatus && <span>{t("restrictedStatus", { status: previewStatus })} </span>}
            {isFlagged && <span>{t("flaggedStatus")}</span>}
          </div>
        )}

        <section className="mt-5 w-full md:mt-7" aria-labelledby="business-profile-title">
          <div className="relative aspect-[2.4/1] min-h-36 max-h-80 w-full overflow-hidden rounded-xl bg-orange-50 sm:min-h-52">
            {heroImage ? (
              <Image
                src={heroImage}
                alt={business.name}
                fill
                unoptimized
                sizes="(max-width: 1080px) 100vw, 1080px"
                className="object-cover"
                priority
              />
            ) : (
              <div role="img" aria-label={business.name} className="flex h-full w-full items-center justify-center bg-orange-50">
                {logo ? (
                  <Image src={logo} alt="" width={128} height={128} unoptimized className="max-h-28 max-w-40 rounded-xl bg-white p-2 object-contain sm:max-h-36 sm:max-w-52" />
                ) : (
                  <span aria-hidden="true" className="text-5xl font-black tracking-tight text-orange-800 sm:text-7xl">{business.name.slice(0, 2).toUpperCase()}</span>
                )}
              </div>
            )}
          </div>

          <div className="mt-5 flex w-full min-w-0 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex min-w-0 items-start gap-4">
              {heroImage && (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border-4 border-white bg-orange-50 sm:h-24 sm:w-24">
                  {logo ? (
                    <Image src={logo} alt="" width={96} height={96} unoptimized className="h-full w-full object-contain" />
                  ) : (
                    <span aria-hidden="true" className="text-2xl font-black text-orange-800">{business.name.slice(0, 2).toUpperCase()}</span>
                  )}
                </div>
              )}
              <div className="min-w-0 pt-1">
                <p className="text-sm font-semibold text-orange-800">{business.category}<span className="px-1.5 text-zinc-400" aria-hidden="true">·</span>{business.industry}</p>
                <h1 id="business-profile-title" className="mt-1 break-words text-2xl font-black tracking-tight text-zinc-950 sm:text-3xl">{business.name}</h1>
                {tags.length > 0 && (
                  <ul aria-label={t("tags")} className="mt-3 flex flex-wrap gap-2">
                    {tags.map((tag) => <li key={tag} className="rounded-full bg-orange-50 px-3 py-1 text-sm font-semibold text-orange-900">{tag}</li>)}
                  </ul>
                )}
                {openingStatus && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-bold" aria-live="polite">
                    <span className={openingStatus.isOpen ? "text-green-800" : "text-zinc-700"}>
                      {openingStatusLabel}
                    </span>
                    {!openingStatus.isOpen && openingStatus.nextOpen && (
                      <span className="font-medium text-zinc-600">
                        {t("hours.opensAt", {
                          day: dayLabels[openingStatus.nextOpen.day],
                          time: formatBusinessTime(openingStatus.nextOpen.minuteOfDay, locale),
                        })}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {isAuthorized && (
              <Link href={"/dashboard/businesses/" + business.id + "/edit"} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-bold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600">
                {t("editListing")}
              </Link>
            )}
          </div>
        </section>

        <div className="mt-5 md:mt-6">
          <BusinessProfileActionBar
            actions={actions}
            shareTitle={business.name}
            labels={{
              actionBar: t("actionBar"),
              call: t("call"),
              whatsapp: t("whatsapp"),
              email: t("email"),
              website: t("website"),
              directions: t("directions"),
              share: t("share"),
              shareComplete: t("shareComplete"),
              copied: t("copied"),
              copyFailed: t("copyFailed"),
            }}
          />
        </div>

        <BusinessProfileOfferingsSection
          groups={offerings}
          businessName={business.name}
          logoUrl={logo}
          rentalHiddenParams={getCatalogHiddenParams(catalogSearchParams, "rentals")}
          labels={{
            title: t("offerings.title"),
            products: t("offerings.products"),
            services: t("offerings.services"),
            menu: t("offerings.menu"),
            rentals: t("offerings.rentals"),
            contactForPrice: t("offerings.contactForPrice"),
            from: t("offerings.from"),
            available: t("offerings.available"),
            soldOut: t("offerings.soldOut"),
            booking: t("offerings.booking"),
            viewProduct: t("offerings.viewProduct"),
            viewService: t("offerings.viewService"),
            viewMenu: t("offerings.viewMenu"),
            bookRental: t("offerings.bookRental"),
            enquireWhatsApp: t("offerings.enquireWhatsApp"),
            callToEnquire: t("offerings.callToEnquire"),
            imageFallback: t("offerings.imageFallback"),
            galleryLabel: t.raw("offerings.galleryLabel") as string,
            photoLabel: t("offerings.photoLabel"),
            previousPhoto: t("offerings.previousPhoto"),
            nextPhoto: t("offerings.nextPhoto"),
            location: t("location"),
            categoryFilter: t("offerings.categoryFilter"),
            allCategories: t("offerings.allCategories"),
            searchLabel: t("offerings.searchLabel"),
            rentalSearchLabel: t("offerings.rentalSearchLabel"),
            serviceSearchLabel: t("offerings.serviceSearchLabel"),
            cityFilter: t("offerings.cityFilter"),
            allCities: t("offerings.allCities"),
            applyFilters: t("offerings.applyFilters"),
            resetFilters: t("offerings.resetFilters"),
            changeFilters: t("offerings.changeFilters"),
            noResults: t("offerings.noResults"),
            resultCount: t.raw("offerings.resultCount") as string,
            pageOf: t.raw("offerings.pageOf") as string,
            previousPage: t("offerings.previousPage"),
            nextPage: t("offerings.nextPage"),
            makeFilter: t("offerings.makeFilter"),
            allMakes: t("offerings.allMakes"),
            startDate: t("offerings.startDate"),
            endDate: t("offerings.endDate"),
            transmissionFilter: t("offerings.transmissionFilter"),
            allTransmissions: t("offerings.allTransmissions"),
            automatic: t("offerings.automatic"),
            manual: t("offerings.manual"),
            seatsFilter: t("offerings.seatsFilter"),
            allSeats: t("offerings.allSeats"),
            fourPassengers: t("offerings.fourPassengers"),
            fivePassengers: t("offerings.fivePassengers"),
            sevenPassengers: t("offerings.sevenPassengers"),
            rentalApplyFilters: t("offerings.rentalApplyFilters"),
            rentalResetFilters: t("offerings.rentalResetFilters"),
            rentalChangeFilters: t("offerings.rentalChangeFilters"),
            emptyResults: t("offerings.emptyResults"),
            rentalResultCount: t.raw("offerings.rentalResultCount") as string,
            first48Shown: t.raw("offerings.first48Shown") as string,
            availabilityConfirmed: t("offerings.availabilityConfirmed"),
            invalidDates: t("offerings.invalidDates"),
          }}
        />

        {(hasProfileContent || hasAsideContent) && <div className={"mt-8 grid w-full min-w-0 gap-9 md:gap-12 " + (hasProfileContent && hasAsideContent ? "md:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.8fr)]" : "md:grid-cols-1")}>
          {hasProfileContent && <div className="min-w-0 space-y-8">
            {business.description.trim() && (
              <section aria-labelledby="business-about-heading">
                <h2 id="business-about-heading" className="text-xl font-bold tracking-tight text-zinc-950">{t("about")}</h2>
                <p className="mt-3 whitespace-pre-line text-base leading-7 text-zinc-700">{business.description}</p>
              </section>
            )}

            {openingHours && Object.keys(openingHours).length > 0 && (
              <BusinessProfileHours
                hours={openingHours}
                locale={locale}
                today={today}
                labels={{
                  title: t("hours.title"),
                  today: t("hours.today"),
                  closed: t("hours.closed"),
                  open24: t("hours.open24"),
                  days: dayLabels,
                }}
              />
            )}

            {gallery.length > 0 && (
              <BusinessProfileGallery
                photos={gallery}
                labels={{
                  title: t("gallery.title"), viewerTitle: t("gallery.viewerTitle"), close: t("gallery.close"),
                  previous: t("gallery.previous"), next: t("gallery.next"), position: t.raw("gallery.position"),
                }}
              />
            )}

            {Object.keys(socialLinks).length > 0 && (
              <BusinessProfileSocialLinks links={socialLinks} labels={{ title: t("social.title"), platforms: {
                facebook: t("social.platforms.facebook"), instagram: t("social.platforms.instagram"),
                x: t("social.platforms.x"), tiktok: t("social.platforms.tiktok"),
                youtube: t("social.platforms.youtube"), linkedin: t("social.platforms.linkedin"),
              } }} />
            )}
          </div>}

          {hasAsideContent && <div className={"min-w-0 border-t border-zinc-200 pt-5 md:border-t-0 md:pt-0 " + (hasProfileContent ? "md:border-l md:pl-7" : "")}>
            {hasContactSection && (
              <section aria-labelledby="business-contact-heading">
                <h2 id="business-contact-heading" className="text-lg font-bold text-zinc-950">{t("contactDetails")}</h2>
                <dl className="mt-4 space-y-4">
                  {business.phone && <div><dt className="text-sm font-semibold text-zinc-500">{t("phone")}</dt><dd className="mt-0.5 break-all text-base text-zinc-800">{business.phone}</dd></div>}
                  {business.email && <div><dt className="text-sm font-semibold text-zinc-500">{t("email")}</dt><dd className="mt-0.5 break-all text-base text-zinc-800">{business.email}</dd></div>}
                  <div><dt className="text-sm font-semibold text-zinc-500">{t("owner")}</dt><dd className="mt-0.5 text-base text-zinc-800">{ownerProfile?.display_name || t("communityPartner")}</dd></div>
                </dl>
              </section>
            )}

            {businessCity && directionsAction?.href && (
              <section aria-labelledby="business-location-heading" className={hasContactSection ? "mt-8 border-t border-zinc-200 pt-6" : ""}>
                <h2 id="business-location-heading" className="text-lg font-bold text-zinc-950">{t("location")}</h2>
                <p className="mt-3 text-base leading-6 text-zinc-700">{businessCity}</p>
                <a href={directionsAction.href} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-bold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 focus-visible:ring-offset-2">
                  {t("getDirections")}
                </a>
              </section>
            )}

          </div>}
        </div>}

        {articles.length > 0 && (
          <section aria-labelledby="business-articles-heading" className="mt-10 border-t border-zinc-200 pt-7">
            <h2 id="business-articles-heading" className="text-xl font-bold tracking-tight text-zinc-950">{t("articles")}</h2>
            <p className="mt-1 text-sm leading-6 text-zinc-600">{t("articlesDescription", { name: business.name })}</p>
            <div className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {articles.map((article) => (
                <ArticleCard
                  key={article.id}
                  title={article.title}
                  excerpt={article.excerpt}
                  coverImage={article.cover_image_url}
                  slug={article.slug}
                  categories={article.categories}
                  tags={article.tags}
                  readingTime={article.reading_time}
                  publishedAt={article.published_at}
                  createdAt={article.created_at}
                />
              ))}
            </div>
          </section>
        )}
      </main>
    </>
  );
}

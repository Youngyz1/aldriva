import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getLocale, getTranslations } from "next-intl/server";
import ArticleCard from "@/components/ArticleCard";
import { BusinessProfileActionBar } from "@/components/businesses/BusinessProfileActionBar";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServer } from "@/lib/supabase-server";
import { buildBusinessProfileActions, getBusinessShareImage } from "@/lib/business-profile-rules.mjs";
import { compactJsonLd, jsonLdScriptValue } from "@/lib/structured-data";
import { getSiteUrl } from "@/lib/site-url";

type Params = { params: Promise<{ slug: string }> };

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
    .select("display_name, avatar_url")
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

  return {
    business,
    ownerProfile,
    isAuthorized,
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
  const shareImage = getBusinessShareImage(business.hero_image, business.logo);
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

export async function BusinessProfilePage({ params }: Params) {
  const { slug } = await params;
  const result = await getBusinessBySlug(slug);
  if (!result || ((result.isRestricted || result.isFlagged) && !result.isAuthorized)) notFound();

  const { business, ownerProfile, isAuthorized, isRestricted, isFlagged, articles } = result;
  const t = await getTranslations("BusinessProfile");
  const locale = await getLocale();
  const directoryHref = locale === "en" ? "/businesses" : "/" + locale + "/businesses";
  const shareImage = getBusinessShareImage(business.hero_image, business.logo);
  const heroImage = business.hero_image;
  const logo = business.logo;
  const tags: string[] = Array.isArray(business.tags) ? business.tags.filter((tag: unknown): tag is string => typeof tag === "string") : [];
  const fullAddress = [business.address, business.city, business.state, business.country]
    .filter((part) => typeof part === "string" && part.trim())
    .join(", ");
  const jsonLd = compactJsonLd({
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: business.name,
    description: business.description,
    image: shareImage || undefined,
    telephone: business.phone || undefined,
    email: business.email || undefined,
    url: business.website || getSiteUrl() + "/businesses/" + business.slug,
    address: {
      "@type": "PostalAddress",
      streetAddress: business.address || undefined,
      addressLocality: business.city || undefined,
      addressRegion: business.state || undefined,
      addressCountry: business.country || undefined,
    },
  });
  const actions = buildBusinessProfileActions(business);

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
            {isRestricted && <span>{t("restrictedStatus", { status: business.status })} </span>}
            {isFlagged && <span>{t("flaggedStatus")}</span>}
          </div>
        )}

        <section className="mt-5 w-full md:mt-7" aria-labelledby="business-profile-title">
          <div className="relative aspect-[2.4/1] min-h-36 max-h-80 w-full overflow-hidden rounded-xl bg-orange-50 sm:min-h-52">
            {heroImage ? (
              <Image
                src={heroImage}
                alt={business.hero_image_alt?.trim() || business.name}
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

        <div className="mt-8 grid w-full min-w-0 gap-9 md:grid-cols-[minmax(0,1.6fr)_minmax(240px,0.8fr)] md:gap-12">
          <section aria-labelledby="business-about-heading">
            <h2 id="business-about-heading" className="text-xl font-bold tracking-tight text-zinc-950">{t("about")}</h2>
            <p className="mt-3 whitespace-pre-line text-base leading-7 text-zinc-700">{business.description}</p>
          </section>

          <section aria-labelledby="business-contact-heading" className="min-w-0 border-t border-zinc-200 pt-5 md:border-t-0 md:border-l md:pl-7 md:pt-0">
            <h2 id="business-contact-heading" className="text-lg font-bold text-zinc-950">{t("contactLocation")}</h2>
            <dl className="mt-4 space-y-4">
              {business.phone && <div><dt className="text-sm font-semibold text-zinc-500">{t("phone")}</dt><dd className="mt-0.5 break-all text-base text-zinc-800">{business.phone}</dd></div>}
              {business.email && <div><dt className="text-sm font-semibold text-zinc-500">{t("email")}</dt><dd className="mt-0.5 break-all text-base text-zinc-800">{business.email}</dd></div>}
              {fullAddress && <div><dt className="text-sm font-semibold text-zinc-500">{t("address")}</dt><dd className="mt-0.5 text-base leading-6 text-zinc-800">{fullAddress}</dd></div>}
              <div><dt className="text-sm font-semibold text-zinc-500">{t("owner")}</dt><dd className="mt-0.5 text-base text-zinc-800">{ownerProfile?.display_name || t("communityPartner")}</dd></div>
            </dl>
          </section>
        </div>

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

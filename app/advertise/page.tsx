import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { MarketingSection } from "@/components/footers";
import PromoteHomepagePageForm from "@/components/public/PromoteHomepagePageForm";
import { getCurrentUser } from "@/lib/auth";
import type { UserHomepageHeroRequest } from "@/lib/homepage-hero-requests";
import { getHomepageHeroRequestImageUrl } from "@/lib/homepage-hero-link-preview";
import { getSiteUrl } from "@/lib/site-url";
import { createSupabaseServer } from "@/lib/supabase-server";

const pageCopy = {
  en: {
    title: "Get featured on Aldriva",
    description: "Show people where to find your business, event, fundraiser, product, promotion or public page.",
    intro: "The Aldriva homepage hero is a rotating collection of public pages near the top of the homepage. It gives visitors a direct way to discover what you share.",
    imageAlt: "Community members gathered around a table",
    featuredTitle: "What can be featured",
    featuredIntro: "Any public page or link can be part of the mix:",
    featuredTypes: ["A business", "An event", "A fundraiser", "A product", "A promotion", "Any public link"],
    stepsTitle: "Three steps to get featured",
    steps: [
      { title: "Create an account", body: "Sign up for Aldriva to get started." },
      { title: "Add your page or link", body: "Choose a public page or link and give it a clear picture." },
      { title: "It goes live in the hero", body: "Your saved page appears among the cards in the homepage hero." },
    ],
    pictureTitle: "Choose a picture people can read at a glance",
    pictureIntro: "The image is often the first thing someone notices. A clear, well-framed picture helps them understand what your link is about.",
    pictureTips: [
      "Use a sharp image with one clear subject.",
      "Keep the main subject near the center, with room around it for different crops.",
      "Avoid small text baked into the picture; it can be hard to read on a card.",
    ],
    pricingTitle: "Pricing",
    pricingPlaceholder: "Placeholder — pricing details will be added here.",
    ctaTitle: "Ready to share your page?",
    ctaBody: "Create an account, add a public page or link, and get it ready for the Aldriva homepage hero.",
    ctaButton: "Sign up to get featured",
    contactLabel: "Questions? Contact us at",
  },
  fr: {
    title: "Mettez votre page en avant sur Aldriva",
    description: "Faites découvrir votre entreprise, événement, collecte, produit, promotion ou page publique.",
    intro: "Le carrousel d’accueil d’Aldriva présente des pages publiques près du haut de la page d’accueil. Il permet aux visiteurs de découvrir facilement ce que vous partagez.",
    imageAlt: "Des membres d’une communauté réunis autour d’une table",
    featuredTitle: "Qu’est-ce qui peut être mis en avant ?",
    featuredIntro: "Toute page ou tout lien public peut apparaître :",
    featuredTypes: ["Une entreprise", "Un événement", "Une collecte de fonds", "Un produit", "Une promotion", "Tout lien public"],
    stepsTitle: "Trois étapes pour être mis en avant",
    steps: [
      { title: "Créez un compte", body: "Inscrivez-vous sur Aldriva pour commencer." },
      { title: "Ajoutez votre page ou votre lien", body: "Choisissez une page ou un lien public et ajoutez une image claire." },
      { title: "Votre page apparaît dans le carrousel", body: "La page enregistrée rejoint les cartes du carrousel d’accueil." },
    ],
    pictureTitle: "Choisissez une image facile à comprendre au premier regard",
    pictureIntro: "L’image est souvent la première chose que l’on remarque. Une photo nette et bien cadrée aide à comprendre le contenu du lien.",
    pictureTips: [
      "Utilisez une image nette avec un sujet bien visible.",
      "Placez le sujet principal près du centre et gardez de l’espace autour pour les recadrages.",
      "Évitez le petit texte intégré à l’image : il peut être difficile à lire sur une carte.",
    ],
    pricingTitle: "Tarifs",
    pricingPlaceholder: "Espace réservé — les détails des tarifs seront ajoutés ici.",
    ctaTitle: "Prêt à partager votre page ?",
    ctaBody: "Créez un compte, ajoutez une page ou un lien public et préparez-le pour le carrousel d’accueil d’Aldriva.",
    ctaButton: "Inscrivez-vous pour être mis en avant",
    contactLabel: "Des questions ? Écrivez-nous à",
  },
} as const;

export async function generateMetadata(): Promise<Metadata> {
  const locale = (await getLocale()) === "fr" ? "fr" : "en";
  const copy = pageCopy[locale];
  const canonical = `/${locale}/advertise`;

  return {
    metadataBase: new URL(getSiteUrl()),
    title: copy.title,
    description: copy.description,
    alternates: {
      canonical,
      languages: { en: "/en/advertise", fr: "/fr/advertise" },
    },
    openGraph: {
      title: copy.title,
      description: copy.description,
      url: canonical,
      siteName: "Aldriva",
      type: "website",
      images: [{ url: "/aldriva-og-image-v2.png", width: 1200, height: 630, alt: "Aldriva" }],
    },
    twitter: {
      card: "summary_large_image",
      title: copy.title,
      description: copy.description,
      images: ["/aldriva-og-image-v2.png"],
    },
  };
}

export default async function AdvertisePage() {
  const locale = (await getLocale()) === "fr" ? "fr" : "en";
  const copy = pageCopy[locale];
  const user = await getCurrentUser().catch(() => null);
  let requests: UserHomepageHeroRequest[] = [];

  if (user) {
    try {
      const supabase = await createSupabaseServer();
      const { data } = await (supabase as any)
        .from("homepage_hero_requests")
        .select("id, user_id, link_url, status, slot, admin_note, created_at, decided_at, request_title_en, request_title_fr, request_image_key")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(10);
      requests = (data ?? []).map((row: {
        id: string;
        user_id: string;
        link_url: string;
        status: UserHomepageHeroRequest["status"];
        slot: number | null;
        admin_note: string | null;
        created_at: string;
        decided_at: string | null;
        request_title_en: string | null;
        request_title_fr: string | null;
        request_image_key: string | null;
      }) => ({
        id: row.id,
        link_url: row.link_url,
        status: row.status,
        slot: row.slot,
        admin_note: row.admin_note,
        created_at: row.created_at,
        decided_at: row.decided_at,
        request_title_en: row.request_title_en,
        request_title_fr: row.request_title_fr,
        request_image_url: typeof row.request_image_key === "string"
          ? getHomepageHeroRequestImageUrl(row.request_image_key, user.id)
          : null,
      })) as UserHomepageHeroRequest[];
    } catch {
      requests = [];
    }
  }

  return (
    <MarketingSection>
      <main className="bg-white text-zinc-950">
        <section className="mx-auto grid max-w-7xl items-center gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[1fr_0.9fr] lg:gap-16 lg:py-20">
          <div>
            <h1 className="max-w-2xl text-balance text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">
              {copy.title}
            </h1>
            <p className="mt-5 max-w-xl text-pretty text-base leading-7 text-zinc-600 sm:text-lg sm:leading-8">
              {copy.intro}
            </p>
          </div>
          <Image
            src="/images/how-it-works/step-2-cover.png"
            alt={copy.imageAlt}
            width={1024}
            height={1024}
            sizes="(min-width: 1024px) 42vw, 100vw"
            preload
            className="aspect-[5/4] w-full rounded-2xl object-cover lg:aspect-[4/3]"
          />
        </section>

        <section className="border-y border-zinc-200">
          <div className="mx-auto grid max-w-7xl gap-6 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[0.65fr_1.35fr] lg:gap-16">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.featuredTitle}</h2>
              <p className="mt-3 max-w-sm leading-7 text-zinc-600">{copy.featuredIntro}</p>
            </div>
            <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">
              {copy.featuredTypes.map((type) => (
                <li key={type} className="border-t border-zinc-200 py-4 text-base font-medium sm:text-lg">
                  {type}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.stepsTitle}</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-10">
            {copy.steps.map((step, index) => (
              <li key={step.title} className="border-t border-zinc-300 pt-4">
                <p className="text-sm font-semibold text-[var(--primary)]">0{index + 1}</p>
                <h3 className="mt-5 text-xl font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-2 max-w-sm leading-7 text-zinc-600">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-y border-zinc-200 bg-zinc-50">
          <div className="mx-auto grid max-w-7xl gap-6 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.pictureTitle}</h2>
              <p className="mt-3 leading-7 text-zinc-600">{copy.pictureIntro}</p>
            </div>
            <ul className="space-y-3 leading-7 text-zinc-700">
              {copy.pictureTips.map((tip) => (
                <li key={tip} className="border-l-2 border-[var(--primary)] pl-4">{tip}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto grid max-w-7xl gap-2 border-b border-zinc-200 px-4 py-8 sm:grid-cols-[0.5fr_1.5fr] sm:px-6">
          <h2 className="font-semibold">{copy.pricingTitle}</h2>
          <p className="text-zinc-600">{copy.pricingPlaceholder}</p>
        </section>

        <PromoteHomepagePageForm locale={locale} signedIn={Boolean(user)} initialRequests={requests} />

        <section className="bg-zinc-950 text-white">
          <div className="mx-auto flex max-w-7xl flex-col items-start gap-6 px-4 py-12 sm:px-6 sm:py-16 md:flex-row md:items-center md:justify-between">
            <div className="max-w-2xl">
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{copy.ctaTitle}</h2>
              <p className="mt-3 leading-7 text-zinc-300">{copy.ctaBody}</p>
              <p className="mt-4 text-sm text-zinc-300">
                {copy.contactLabel}{" "}
                <a className="font-semibold text-white underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" href="mailto:support@aldriva.com">
                  support@aldriva.com
                </a>
              </p>
            </div>
            <Link
              href="/signup"
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[var(--primary)] px-6 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 sm:w-auto"
            >
              {copy.ctaButton}
            </Link>
          </div>
        </section>
      </main>
    </MarketingSection>
  );
}

/* eslint-disable react/no-unescaped-entities */
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale } from "next-intl/server";
import { getSiteUrl } from "@/lib/site-url";
import { BRAND } from "@/config/branding";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: "Cookie Policy — Aldriva",
  description: "Read Aldriva's cookie policy.",
  openGraph: {
    title: "Cookie Policy — Aldriva",
    description: "Read Aldriva's cookie policy.",
    url: `${getSiteUrl()}/cookies`,
    siteName: "Aldriva",
    images: [{ url: "/aldriva-og-image-v2.png", width: 1200, height: 630 }],
  },
};

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export default async function CookiesPage() {
  const locale = await getLocale();
  const isFr = locale === "fr";

  const sections = isFr
    ? [
        "Qu’est-ce qu’un cookie",
        "Comment nous utilisons les cookies",
        "Types de cookies utilisés",
        "Vos choix concernant les cookies",
        "Modifications de cette politique",
        "Nous contacter",
      ]
    : [
        "What Are Cookies",
        "How We Use Cookies",
        "Types of Cookies We Use",
        "Your Choices Regarding Cookies",
        "Changes to This Cookie Policy",
        "Contact Us",
      ];

  return (
    <main className="min-h-screen bg-white text-zinc-950">
      <section className="border-b border-zinc-200 bg-zinc-50 px-4 py-10 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <p className="text-sm font-bold text-zinc-500">
            {isFr ? "Centre d’aide" : "Help Center"}
          </p>
        </div>
      </section>

      <section className="px-4 py-10 sm:px-6 sm:py-14">
        <div className="mx-auto grid max-w-7xl gap-10 lg:grid-cols-[280px_1fr]">
          <aside className="lg:sticky lg:top-24 lg:self-start">
            <p className="text-sm font-black text-zinc-500">
              {isFr ? "Centre d’aide" : "Help Center"}
            </p>
            <p className="mt-2 text-sm font-black uppercase tracking-wide text-orange-600">
              {isFr ? "Conditions et politiques" : "Terms and policies"}
            </p>
            <nav className="mt-6 max-h-[calc(100vh-180px)] space-y-2 overflow-auto pr-2 text-sm">
              {sections.map((section, index) => (
                <a
                  key={section}
                  href={`#${slugify(section)}`}
                  className="block rounded-lg px-3 py-2 font-semibold text-zinc-600 transition hover:bg-orange-50 hover:text-orange-700"
                >
                  {index + 1}. {section}
                </a>
              ))}
            </nav>
          </aside>

          <article className="max-w-4xl">
            <div className="border-b border-zinc-200 pb-8">
              <p className="text-sm font-black uppercase tracking-wide text-orange-600">
                {isFr ? "Conditions et politiques" : "Terms and policies"}
              </p>
              <h1 className="mt-3 text-4xl font-black leading-tight sm:text-5xl">
                {isFr ? "Politique de cookies Aldriva" : "Aldriva Cookie Policy"}
              </h1>
              <p className="mt-4 text-base font-semibold text-zinc-500">
                {isFr ? "Dernière mise à jour : 10 décembre 2026" : "Last Updated: December 10, 2026"}
              </p>
              <p className="mt-6 text-lg leading-8 text-zinc-700">
                {isFr
                  ? "Cette politique explique comment Aldriva utilise les cookies et le stockage local du navigateur lorsque vous visitez notre plateforme, achetez des billets, gérez des événements, des collectes de fonds ou des services."
                  : "This Cookie Policy explains how Aldriva uses cookies and browser local storage when you visit our platform, buy tickets, manage events, run fundraisers, or use business services."}
              </p>
            </div>

            <div className="mt-8 rounded-lg border border-orange-200 bg-orange-50 p-5">
              <h2 className="text-lg font-black">{isFr ? "Dans cet article" : "In this article"}</h2>
              <ol className="mt-4 grid gap-2 text-sm font-semibold text-zinc-700 sm:grid-cols-2">
                {sections.map((section, index) => (
                  <li key={section}>
                    <a className="hover:text-orange-700" href={`#${slugify(section)}`}>
                      {index + 1}. {section}
                    </a>
                  </li>
                ))}
              </ol>
            </div>

            {isFr ? (
              <div className="policy-content mt-10 space-y-10 text-base leading-8 text-zinc-700">
                <section id={slugify(sections[0])}>
                  <h2 className="text-2xl font-black text-zinc-950">1. {sections[0]}.</h2>
                  <p className="mt-3">
                    Les cookies sont de petits fichiers texte enregistrés par votre navigateur lorsque vous visitez un site web. Nous utilisons également le stockage local du navigateur (<code>localStorage</code>) pour mémoriser votre choix de consentement aux cookies et vos préférences d’affichage.
                  </p>
                </section>

                <section id={slugify(sections[1])}>
                  <h2 className="text-2xl font-black text-zinc-950">2. {sections[1]}.</h2>
                  <p className="mt-3">Nous utilisons les cookies et le stockage du navigateur pour :</p>
                  <ul className="mt-3 list-disc space-y-2 pl-6">
                    <li>Maintenir votre session ouverte et sécurisée sur votre compte Aldriva.</li>
                    <li>Mémoriser vos préférences (langue, thème clair/sombre, choix de consentement).</li>
                    <li>Sécuriser les paiements, réservations, achats de billets et dons.</li>
                    <li>Mesurer l’audience via Google Analytics uniquement si vous avez cliqué sur « Accepter » dans la bannière de consentement.</li>
                  </ul>
                </section>

                <section id={slugify(sections[2])}>
                  <h2 className="text-2xl font-black text-zinc-950">3. {sections[2]}.</h2>
                  <div className="mt-4 space-y-4">
                    <div>
                      <h3 className="font-bold text-zinc-950">3.1 Cookies et stockage essentiels.</h3>
                      <p className="mt-1">
                        Indispensables à l’authentification, à la sécurité des sessions, au paiement et à l’enregistrement de votre choix de consentement (<code>Aldriva-cookie-consent</code>). Ils ne peuvent pas être désactivés sans affecter le fonctionnement du site.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-950">3.2 Cookies d’analyse (Google Analytics, facultatifs).</h3>
                      <p className="mt-1">
                        Nous utilisons Google Analytics uniquement après votre accord explicite (« Accepter »). Tant que vous n’avez pas fait de choix, ou si vous cliquez sur « Refuser », aucun script ni cookie Google Analytics n’est chargé. Google Analytics est également désactivé sur les écrans internes de cuisine.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-950">3.3 Préférences et fonctionnalités.</h3>
                      <p className="mt-1">
                        Mémorisent vos paramètres d’affichage (mode clair/sombre) et la langue sélectionnée.
                      </p>
                    </div>
                  </div>
                </section>

                <section id={slugify(sections[3])}>
                  <h2 className="text-2xl font-black text-zinc-950">4. {sections[3]}.</h2>
                  <ul className="mt-3 list-disc space-y-2 pl-6">
                    <li>
                      <span className="font-bold">Bannière de consentement :</span> Vous pouvez accepter ou refuser les cookies d’analyse lors de votre visite. En cas de refus ou d’absence de choix, Google Analytics ne se charge pas.
                    </li>
                    <li>
                      <span className="font-bold">Paramètres du navigateur :</span> Vous pouvez bloquer ou supprimer les cookies à tout moment depuis les réglages de votre navigateur.
                    </li>
                  </ul>
                </section>

                <section id={slugify(sections[4])}>
                  <h2 className="text-2xl font-black text-zinc-950">5. {sections[4]}.</h2>
                  <p className="mt-3">
                    Nous pouvons mettre à jour cette politique de temps à autre en modifiant la date de dernière mise à jour ci-dessus.
                  </p>
                </section>

                <section id={slugify(sections[5])}>
                  <h2 className="text-2xl font-black text-zinc-950">6. {sections[5]}.</h2>
                  <p className="mt-3">
                    Pour toute question concernant cette politique, écrivez-nous à{" "}
                    <a className="font-bold text-orange-600" href={`mailto:${BRAND.supportEmail}`}>
                      {BRAND.supportEmail}
                    </a>.
                  </p>
                </section>
              </div>
            ) : (
              <div className="policy-content mt-10 space-y-10 text-base leading-8 text-zinc-700">
                <section id="what-are-cookies">
                  <h2 className="text-2xl font-black text-zinc-950">1. What Are Cookies.</h2>
                  <p className="mt-3">
                    Cookies are small text files stored on your browser or device when you visit websites.
                    We also use browser local storage (<code>localStorage</code>) to remember your cookie consent choice
                    and display preferences.
                  </p>
                </section>

                <section id="how-we-use-cookies">
                  <h2 className="text-2xl font-black text-zinc-950">2. How We Use Cookies.</h2>
                  <p className="mt-3">We use cookies and browser storage to:</p>
                  <ul className="mt-3 list-disc space-y-2 pl-6">
                    <li>Keep you signed into your Aldriva account and protect sessions.</li>
                    <li>Remember your settings, language, theme, and cookie consent choice.</li>
                    <li>Process ticket purchases, bookings, orders, and fundraiser donations safely.</li>
                    <li>Measure site usage with Google Analytics only if you click Accept on our cookie banner.</li>
                  </ul>
                </section>

                <section id="types-of-cookies-we-use">
                  <h2 className="text-2xl font-black text-zinc-950">3. Types of Cookies We Use.</h2>
                  <div className="mt-4 space-y-4">
                    <div>
                      <h3 className="font-bold text-zinc-950">3.1 Essential Cookies and Storage.</h3>
                      <p className="mt-1">
                        Necessary for authentication, session security, payments, and storing your consent decision
                        (<code>Aldriva-cookie-consent</code>). Features like sign-in and checkout cannot work without them.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-950">3.2 Optional Analytics Cookies (Google Analytics).</h3>
                      <p className="mt-1">
                        Google Analytics loads only after you click Accept on the cookie banner. Before you choose,
                        or if you click Decline, Google Analytics scripts and cookies do not load. Google Analytics is
                        also disabled on private kitchen worker routes.
                      </p>
                    </div>
                    <div>
                      <h3 className="font-bold text-zinc-950">3.3 Preference and Functional Storage.</h3>
                      <p className="mt-1">
                        Remembers your appearance theme (light/dark mode) and selected language.
                      </p>
                    </div>
                  </div>
                </section>

                <section id="your-choices-regarding-cookies">
                  <h2 className="text-2xl font-black text-zinc-950">4. Your Choices Regarding Cookies.</h2>
                  <ul className="mt-3 list-disc space-y-2 pl-6">
                    <li>
                      <span className="font-bold">Consent Banner:</span> You can Accept or Decline optional analytics cookies.
                      Nothing loads for Google Analytics before a choice or after Decline.
                    </li>
                    <li>
                      <span className="font-bold">Browser Settings:</span> You can configure your browser to refuse or delete
                      cookies at any time. Disabling essential cookies will prevent signing in or checking out.
                    </li>
                  </ul>
                </section>

                <section id="changes-to-this-cookie-policy">
                  <h2 className="text-2xl font-black text-zinc-950">5. Changes to This Cookie Policy.</h2>
                  <p className="mt-3">
                    We may update this Cookie Policy from time to time by updating the "Last Updated" date at the top of this page.
                  </p>
                </section>

                <section id="contact-us">
                  <h2 className="text-2xl font-black text-zinc-950">6. Contact Us.</h2>
                  <p className="mt-3">
                    If you have any questions about our use of cookies, email us at{" "}
                    <a className="font-bold text-orange-600" href={`mailto:${BRAND.supportEmail}`}>
                      {BRAND.supportEmail}
                    </a>.
                  </p>
                </section>
              </div>
            )}

            <div className="mt-12 rounded-lg border border-zinc-200 bg-zinc-50 p-6">
              <h2 className="text-xl font-black">{isFr ? "Des questions ?" : "Still have questions?"}</h2>
              <p className="mt-3 text-base leading-7 text-zinc-700">
                {isFr
                  ? "Contactez le support Aldriva pour toute question sur la confidentialité ou vos données."
                  : "Contact Aldriva support for privacy requests, account questions, and policy questions."}
              </p>
              <a
                href={`mailto:${BRAND.supportEmail}`}
                className="mt-5 inline-flex rounded-full bg-orange-600 px-6 py-3 font-black text-white transition hover:bg-orange-700"
              >
                {isFr ? "Nous contacter" : "Contact us"}
              </a>
            </div>

            <div className="mt-10 flex flex-wrap gap-x-5 gap-y-3 border-t border-zinc-200 pt-6 text-sm font-bold text-zinc-500">
              <Link href="/about" className="hover:text-orange-600">{isFr ? "À propos" : "About"}</Link>
              <Link href="/events" className="hover:text-orange-600">{isFr ? "Événements" : "Events"}</Link>
              <Link href="/privacy" className="hover:text-orange-600">{isFr ? "Confidentialité" : "Privacy"}</Link>
              <Link href="/signup" className="hover:text-orange-600">{isFr ? "Créer un compte" : "Create account"}</Link>
            </div>
          </article>
        </div>
      </section>
    </main>
  );
}

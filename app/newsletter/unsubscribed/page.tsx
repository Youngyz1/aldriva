import type { Metadata } from "next";
import Link from "next/link";
import { getLocale } from "next-intl/server";

export const metadata: Metadata = {
  title: "Newsletter — Aldriva",
  robots: { index: false, follow: false },
};

export default async function NewsletterUnsubscribedPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; lang?: string }>;
}) {
  const params = await searchParams;
  const locale = await getLocale();
  const isFr = (params.lang ?? locale) === "fr";
  const ok = params.status === "ok";

  const copy = ok
    ? isFr
      ? {
          title: "Vous êtes désabonné",
          body: "Nous ne vous enverrons plus l’infolettre. Les e-mails transactionnels liés à vos achats ou réservations restent inchangés.",
        }
      : {
          title: "You are unsubscribed",
          body: "We will not send you the newsletter again. Transactional emails about your purchases or bookings are unaffected.",
        }
    : isFr
      ? {
          title: "Ce lien n’est pas valide",
          body: "Nous n’avons pas pu traiter cette demande. Si vous recevez encore l’infolettre, utilisez le lien de désabonnement présent dans l’e-mail.",
        }
      : {
          title: "This link is not valid",
          body: "We could not process this request. If you still receive the newsletter, use the unsubscribe link inside the email itself.",
        };

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-4 py-16 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="max-w-lg text-center">
        <p className="text-xs font-black uppercase tracking-wide text-orange-600">Aldriva</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight">{copy.title}</h1>
        <p className="mt-3 text-base leading-7 text-zinc-600 dark:text-zinc-400">{copy.body}</p>
        <Link
          href="/"
          className="mt-8 inline-flex rounded-xl bg-orange-600 px-6 py-3 text-sm font-bold text-white transition hover:bg-orange-700"
        >
          {isFr ? "Retour à l’accueil" : "Back to home"}
        </Link>
      </div>
    </main>
  );
}

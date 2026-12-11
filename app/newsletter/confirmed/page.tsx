import type { Metadata } from "next";
import Link from "next/link";
import { getLocale } from "next-intl/server";

export const metadata: Metadata = {
  title: "Newsletter — Aldriva",
  robots: { index: false, follow: false },
};

export default async function NewsletterConfirmedPage({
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
          title: "Votre inscription est confirmée",
          body: "Vous recevrez désormais l’infolettre d’Aldriva dans la langue choisie. Chaque e-mail contient un lien de désabonnement.",
        }
      : {
          title: "Your subscription is confirmed",
          body: "You will now receive the Aldriva newsletter in the language you chose. Every email includes an unsubscribe link.",
        }
    : isFr
      ? {
          title: "Ce lien n’est plus valable",
          body: "Le lien de confirmation a expiré ou a déjà été utilisé. Inscrivez-vous à nouveau depuis le pied de page si vous le souhaitez.",
        }
      : {
          title: "This link is no longer valid",
          body: "The confirmation link has expired or was already used. You can sign up again from the footer if you wish.",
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

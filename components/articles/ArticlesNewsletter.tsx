"use client";

import { useTranslations } from "next-intl";
import { NewsletterSignupForm } from "@/components/newsletter/NewsletterSignupForm";

/**
 * Articles landing newsletter block. Uses the real double opt-in sign-up
 * (confirmation email first); nothing is described as "subscribed" here.
 */
export default function ArticlesNewsletter() {
  const t = useTranslations("Newsletter");

  return (
    <section className="border-t border-zinc-200 px-4 py-16 sm:px-6 sm:py-20 lg:px-8 dark:border-zinc-800">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-black uppercase tracking-wide text-orange-600">
          Newsletter
        </p>
        <h2 className="mt-3 text-3xl font-black tracking-tight text-zinc-950 sm:text-4xl dark:text-white">
          {t("newsletterTitle")}
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-base leading-7 text-zinc-600 dark:text-zinc-400">
          {t("description")}
        </p>
        <div className="mt-8 text-left">
          <NewsletterSignupForm source="articles" variant="feature" />
        </div>
      </div>
    </section>
  );
}

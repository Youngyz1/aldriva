import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  IconArrowRight,
  IconBuildingStore,
  IconCalendarEvent,
  IconHeart,
} from "@tabler/icons-react";
import { getDashboardContext, supabaseAdmin } from "@/lib/dashboard-context";
import { loadPersonalAnalyticsEntities } from "@/lib/analytics/personal";

function PersonalAnalyticsSkeleton() {
  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6 animate-pulse">
      <div className="h-10 w-64 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-36 rounded-[22px] bg-zinc-200 dark:bg-zinc-800" />
        ))}
      </div>
    </div>
  );
}

export default function AccountAnalyticsPage() {
  return (
    <Suspense fallback={<PersonalAnalyticsSkeleton />}>
      <AccountAnalyticsContent />
    </Suspense>
  );
}

async function AccountAnalyticsContent() {
  const ctx = await getDashboardContext();
  if (!ctx) redirect("/login");

  const t = await getTranslations("EntityAnalytics");
  const cards = await loadPersonalAnalyticsEntities(supabaseAdmin, ctx);

  const iconForKind = (kind: "business" | "event" | "fundraiser") => {
    if (kind === "business") {
      return <IconBuildingStore className="w-5 h-5 text-[#ea580c] shrink-0" />;
    }
    if (kind === "event") {
      return <IconCalendarEvent className="w-5 h-5 text-[#ea580c] shrink-0" />;
    }
    return <IconHeart className="w-5 h-5 text-[#ea580c] shrink-0" />;
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            {t("personalTitle")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("personalSubtitle")}
          </p>
        </div>
        <Link
          href="/dashboard"
          className="rounded-full border border-zinc-200 dark:border-zinc-800 px-4 py-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
        >
          {t("backToHome")}
        </Link>
      </div>

      {cards.length === 0 ? (
        <section className="rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-8 text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {t("personalEmpty")}
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((item) => (
            <Link
              key={`${item.kind}:${item.id}`}
              href={item.analyticsHref}
              className="group rounded-[22px] border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 flex flex-col justify-between gap-4 hover:border-[#ea580c]/60 transition-colors"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {iconForKind(item.kind)}
                    <span className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                      {t(`kinds.${item.kind}`)}
                    </span>
                  </div>
                  {item.status ? (
                    <span className="rounded-full bg-zinc-100 dark:bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                      {item.status}
                    </span>
                  ) : null}
                </div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {item.title}
                </h2>
                {item.subtitle ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                    {item.subtitle}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800/80 text-xs font-semibold text-[#ea580c]">
                <span>{t("openAnalytics")}</span>
                <IconArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

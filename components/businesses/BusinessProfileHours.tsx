import type { BusinessDayKey, BusinessOpeningHours } from "@/lib/business-profile-details.mjs";
import { BUSINESS_PROFILE_DAYS, formatBusinessTime } from "@/lib/business-profile-details.mjs";

type Props = {
  hours: BusinessOpeningHours;
  locale: string;
  today: BusinessDayKey | null;
  labels: {
    title: string;
    today: string;
    closed: string;
    open24: string;
    days: Record<BusinessDayKey, string>;
  };
};

export function BusinessProfileHours({ hours, locale, today, labels }: Props) {
  return (
    <section aria-labelledby="business-hours-heading" className="border-t border-zinc-200 pt-7">
      <h2 id="business-hours-heading" className="text-xl font-bold tracking-tight text-zinc-950">{labels.title}</h2>
      <ul className="mt-3 max-w-2xl">
        {BUSINESS_PROFILE_DAYS.map((day) => {
          const schedule = hours[day];
          const ranges = schedule && "ranges" in schedule ? schedule.ranges : [];
          const open24Hours = ranges.length === 1 && ranges[0].open === "00:00" && ranges[0].close === "23:59";
          const isToday = today === day;
          let rangeLabel = labels.closed;
          if (open24Hours) {
            rangeLabel = labels.open24;
          } else if (ranges.length > 0) {
            rangeLabel = ranges
              .map((range) => formatBusinessTime(Number(range.open.slice(0, 2)) * 60 + Number(range.open.slice(3)), locale) + "–" + formatBusinessTime(Number(range.close.slice(0, 2)) * 60 + Number(range.close.slice(3)), locale))
              .join(", ");
          }
          return (
            <li
              key={day}
              aria-current={isToday ? "date" : undefined}
              className={
                "flex flex-col gap-1 border-b border-zinc-200 py-3 sm:flex-row sm:items-center sm:justify-between " +
                (isToday ? "border-l-4 border-l-orange-700 bg-orange-50/60 pl-3" : "border-l-4 border-l-transparent pl-3")
              }
            >
              <span className="flex items-center gap-2 text-base font-semibold text-zinc-900">
                {labels.days[day]}
                {isToday && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-900">{labels.today}</span>}
              </span>
              <span className="text-base leading-6 text-zinc-700">
                {rangeLabel}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

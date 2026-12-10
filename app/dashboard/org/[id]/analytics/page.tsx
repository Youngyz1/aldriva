import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServer } from "@/lib/supabase-server";
import { isOrganizerDashboardBusiness } from "@/lib/organizer-dashboard-classifier";
import { resolveActiveBusiness, getActiveBusinessCookieName } from "@/lib/active-business";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { checkTenantAccess, type EntityRole } from "@/lib/entity-auth";
import { getCapabilitiesForBusiness } from "@/lib/business-taxonomy";
import { resolvePeriodRange } from "@/lib/dashboard/date-range";
import { resolveSiteTimezone, DEFAULT_SITE_TIMEZONE } from "@/lib/date-timezone";
import { StatCard } from "@/components/dashboard/overview/StatCard";
import { BusinessAnalyticsClient } from "@/components/dashboard/analytics/BusinessAnalyticsClient";
import {
  loadBusinessAnalyticsData,
  parseAnalyticsPeriodDays,
} from "@/lib/analytics/business";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHIFT_LIMIT = 5000;
const MAX_DAYS = 366;
type Kind = "7d" | "30d" | "month" | "custom";

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return toIso(new Date(Date.UTC(y, m - 1, d + n)));
}
function isRealDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function dayDiff(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}
function minutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function first(v: string | string[] | undefined): string | null {
  return typeof v === "string" ? v : null;
}

type ShiftRow = {
  id: string;
  staff_member_id: string;
  branch_id: string | null;
  shift_date: string;
  starts_at: string;
  ends_at: string;
  status: "scheduled" | "cancelled";
};
type Agg = { minutes: number; shifts: number; cancelled: number };

export default async function OrgAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id: organizerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const admin = createSupabaseAdmin();
  const { data: businesses } = await admin
    .from("businesses")
    .select("id, name, slug, status, industry, category, business_type, offerings, logo, country, created_at")
    .eq("organizer_id", organizerId);
  const eligible = (businesses ?? []).filter(isOrganizerDashboardBusiness);
  if (eligible.length === 0) return notFound();

  const sp = searchParams ? await searchParams : {};
  const cookieStore = await cookies();
  const activeBusiness = resolveActiveBusiness(eligible, {
    searchParamBusinessId: first(sp.business),
    cookieBusinessId: cookieStore.get(getActiveBusinessCookieName(organizerId))?.value ?? null,
  });
  if (!activeBusiness) return notFound();

  const auth = await assertCanAccessBusinessStaffArea(activeBusiness.id);
  if (!auth.ok) return notFound();

  const t = await getTranslations("Workforce");
  const tAnalytics = await getTranslations("BusinessAnalytics");
  const locale = await getLocale();

  const rawTab = first(sp.tab);
  const activeTab: "performance" | "workforce" =
    rawTab === "workforce" ||
    (rawTab !== "performance" && (first(sp.period) !== null || first(sp.branch) !== null))
      ? "workforce"
      : "performance";
  const businessQuery = first(sp.business) ? `&business=${encodeURIComponent(activeBusiness.id)}` : "";

  // ---- Site timezone (same source as the Overview) ----
  const { data: siteRows } = await admin
    .from("tenant_websites")
    .select("metadata, created_at")
    .eq("tenant_id", organizerId);
  const firstSite = [...(siteRows ?? [])].sort((a, b) =>
    String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
  )[0];
  const siteMeta =
    firstSite?.metadata && typeof firstSite.metadata === "object"
      ? (firstSite.metadata as Record<string, unknown>)
      : {};
  const tz = resolveSiteTimezone(siteMeta.timezone, DEFAULT_SITE_TIMEZONE);

  if (activeTab === "performance") {
    const periodDays = parseAnalyticsPeriodDays(first(sp.days));
    const [{ data: organizerRow }] = await Promise.all([
      admin
        .from("organizers")
        .select("user_id")
        .eq("id", organizerId)
        .maybeSingle(),
    ]);

    const taxCaps = getCapabilitiesForBusiness(
      activeBusiness.industry || "",
      activeBusiness.category || "",
      activeBusiness.business_type || ""
    ) as readonly string[];
    const offerings = Array.isArray(activeBusiness.offerings)
      ? (activeBusiness.offerings as string[])
      : [];

    const analyticsData = await loadBusinessAnalyticsData(admin, {
      businessId: activeBusiness.id,
      organizerId,
      organizerUserId: organizerRow?.user_id ?? null,
      capabilities: {
        foodOrders:
          offerings.includes("food_orders") ||
          taxCaps.some((c) => ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(c)),
        tableReservations:
          offerings.includes("table_reservations") ||
          taxCaps.includes("RESERVATIONS"),
        appointmentBookings:
          offerings.includes("appointment_bookings") ||
          taxCaps.includes("APPOINTMENTS"),
        rental:
          offerings.includes("rentals") ||
          taxCaps.some((c) => ["VEHICLES", "VEHICLE_RENTAL"].includes(c)),
        products:
          offerings.includes("shop") ||
          offerings.includes("products") ||
          taxCaps.includes("PRODUCTS"),
      },
      periodDays,
      timezone: tz,
      locale,
    });

    return (
      <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
              {tAnalytics("title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {activeBusiness.name}
            </p>
          </div>
          <div className="inline-flex items-center rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-1 gap-1">
            <Link
              href={`?tab=performance&days=${periodDays}${businessQuery}`}
              className="px-4 py-1.5 rounded-full text-sm font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
            >
              {tAnalytics("tabPerformance")}
            </Link>
            <Link
              href={`?tab=workforce${businessQuery}`}
              className="px-4 py-1.5 rounded-full text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900"
            >
              {tAnalytics("tabWorkforce")}
            </Link>
          </div>
        </div>

        <BusinessAnalyticsClient data={analyticsData} businessQuery={businessQuery} />
      </div>
    );
  }

  // ---- Period ----
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const rawKind = first(sp.period);
  let kind: Kind = rawKind === "30d" || rawKind === "month" || rawKind === "custom" ? rawKind : "7d";
  let from = addDays(todayIso, -6);
  let to = todayIso;
  let invalid = false;
  if (kind === "30d") from = addDays(todayIso, -29);
  else if (kind === "month") from = todayIso.slice(0, 8) + "01";
  else if (kind === "custom") {
    const f = first(sp.from);
    const e = first(sp.to);
    if (f && e && isRealDate(f) && isRealDate(e) && f <= e && dayDiff(f, e) < MAX_DAYS) {
      from = f;
      to = e;
    } else {
      invalid = true;
      kind = "7d";
    }
  }
  const totalDays = dayDiff(from, to) + 1;

  // ---- Data (session client: RLS decides what this person may see) ----
  const supabase = await createSupabaseServer();
  const { data: branchRows } = await supabase
    .from("business_branches")
    .select("id, label, status")
    .eq("business_id", activeBusiness.id)
    .order("label", { ascending: true });
  const branches = (branchRows ?? []) as { id: string; label: string; status: "active" | "archived" }[];
  const rawBranch = first(sp.branch);
  const branchFilter = rawBranch && branches.some((b) => b.id === rawBranch) ? rawBranch : "";

  let shiftQuery = supabase
    .from("staff_shifts")
    .select("id, staff_member_id, branch_id, shift_date, starts_at, ends_at, status")
    .eq("business_id", activeBusiness.id)
    .gte("shift_date", from)
    .lte("shift_date", to)
    .order("shift_date", { ascending: true })
    .limit(SHIFT_LIMIT);
  if (branchFilter) shiftQuery = shiftQuery.eq("branch_id", branchFilter);

  let staffQuery = supabase
    .from("staff_members")
    .select("id, full_name, branch_id")
    .eq("business_id", activeBusiness.id)
    .eq("status", "active");
  if (branchFilter) staffQuery = staffQuery.eq("branch_id", branchFilter);

  const [shiftRes, staffRes] = await Promise.all([shiftQuery, staffQuery]);
  const shifts = (shiftRes.data ?? []) as ShiftRow[];
  const staff = (staffRes.data ?? []) as { id: string; full_name: string; branch_id: string | null }[];
  const truncated = shifts.length >= SHIFT_LIMIT;

  // ---- Business numbers (admin client, same rules as the Overview) ----
  const tenantAccess = await checkTenantAccess(
    user.id,
    organizerId,
    ["owner", "admin", "manager", "editor"] as EntityRole[]
  );
  const caps = getCapabilitiesForBusiness(
    activeBusiness.industry || "",
    activeBusiness.category || "",
    activeBusiness.business_type || ""
  ) as readonly string[];
  const showOrders =
    tenantAccess.hasAccess && caps.some((c) => ["ORDERS", "ONLINE_ORDERING", "MENU"].includes(c));
  const showRental =
    tenantAccess.hasAccess && caps.some((c) => ["VEHICLES", "VEHICLE_RENTAL"].includes(c));
  const range = resolvePeriodRange(kind, tz, from, to);

  let orderCount = 0;
  let grossSales = 0;
  let orderCurrency = "USD";
  let rentalRevenue = 0;
  let bookingsCreated = 0;
  let pickups = 0;
  let returns = 0;
  let businessTruncated = false;

  if (showOrders) {
    const { data } = await admin
      .from("orders")
      .select("total_amount, currency, status, payment_status")
      .eq("organizer_id", organizerId)
      .gte("created_at", range.fromIso)
      .lte("created_at", range.toIso)
      .neq("status", "cancelled")
      .limit(SHIFT_LIMIT);
    const rows = (data ?? []) as { total_amount: number | string | null; currency: string | null; payment_status: string | null }[];
    if (rows.length >= SHIFT_LIMIT) businessTruncated = true;
    const valid = rows.filter((o) => o.payment_status !== "refunded");
    orderCount = valid.length;
    grossSales = valid.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);
    if (valid[0]?.currency) orderCurrency = valid[0].currency;
  }

  if (showRental) {
    const [payRes, createdRes, pickRes, retRes] = await Promise.all([
      admin
        .from("rental_payments")
        .select("amount, kind, direction")
        .eq("organizer_id", organizerId)
        .eq("applied", true)
        .gte("created_at", range.fromIso)
        .lte("created_at", range.toIso)
        .limit(SHIFT_LIMIT),
      admin
        .from("rental_bookings")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .gte("created_at", range.fromIso)
        .lte("created_at", range.toIso),
      admin
        .from("rental_bookings")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .gte("starts_at", range.fromIso)
        .lte("starts_at", range.toIso),
      admin
        .from("rental_bookings")
        .select("id", { count: "exact", head: true })
        .eq("organizer_id", organizerId)
        .gte("ends_at", range.fromIso)
        .lte("ends_at", range.toIso),
    ]);
    const pays = (payRes.data ?? []) as { amount: number | string | null; kind: string; direction: string }[];
    if (pays.length >= SHIFT_LIMIT) businessTruncated = true;
    for (const p of pays) {
      const amount = Number(p.amount) || 0;
      if (p.direction === "credit" && (p.kind === "rental_charge" || p.kind === "advance" || p.kind === "balance")) {
        rentalRevenue += amount;
      } else if (p.direction === "debit" && p.kind === "refund") {
        rentalRevenue -= amount;
      }
    }
    bookingsCreated = createdRes.count ?? 0;
    pickups = pickRes.count ?? 0;
    returns = retRes.count ?? 0;
  }

  // ---- Aggregation ----
  const total: Agg = { minutes: 0, shifts: 0, cancelled: 0 };
  const byBranch = new Map<string, Agg>();
  const byStaff = new Map<string, Agg>();
  const coveredDays = new Set<string>();
  const bump = (m: Map<string, Agg>, key: string, s: ShiftRow, mins: number) => {
    const a = m.get(key) ?? { minutes: 0, shifts: 0, cancelled: 0 };
    if (s.status === "cancelled") a.cancelled += 1;
    else {
      a.minutes += mins;
      a.shifts += 1;
    }
    m.set(key, a);
  };
  for (const s of shifts) {
    const mins = Math.max(0, minutes(s.ends_at) - minutes(s.starts_at));
    if (s.status === "cancelled") total.cancelled += 1;
    else {
      total.minutes += mins;
      total.shifts += 1;
      coveredDays.add(s.shift_date);
    }
    bump(byBranch, s.branch_id ?? "none", s, mins);
    bump(byStaff, s.staff_member_id, s, mins);
  }
  const uncoveredDays = Math.max(0, totalDays - coveredDays.size);
  const attempted = total.shifts + total.cancelled;
  const cancelRate = attempted === 0 ? 0 : (total.cancelled / attempted) * 100;

  const num = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const hours = (m: number) => `${num.format(m / 60)} h`;
  const dayFmt = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  };
  const staffName = new Map(staff.map((s) => [s.id, s.full_name]));
  const branchName = (id: string) =>
    id === "none" ? t("rsNoBranch") : branches.find((b) => b.id === id)?.label ?? "-";

  const branchRowsOut = [...byBranch.entries()].sort((a, b) => b[1].minutes - a[1].minutes);
  const staffRowsOut = [...byStaff.entries()].sort((a, b) => b[1].minutes - a[1].minutes);

  const cards: { label: string; value: string }[] = [
    { label: t("anScheduledHours"), value: hours(total.minutes) },
    { label: t("anShifts"), value: String(total.shifts) },
    { label: t("anCancelledShifts"), value: String(total.cancelled) },
    { label: t("anCancelRate"), value: `${num.format(cancelRate)} %` },
    { label: t("anActiveStaff"), value: String(staff.length) },
    { label: t("anUncoveredDays"), value: String(uncoveredDays) },
  ];

  const field = "rounded-[14px] border border-border bg-card px-3.5 py-2 text-sm font-medium text-foreground";

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-5 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">{t("anTitle")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("anSubtitle")} {dayFmt(from)} - {dayFmt(to)}
          </p>
        </div>
        <div className="inline-flex items-center rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-1 gap-1">
          <Link
            href={`?tab=performance${businessQuery}`}
            className="px-4 py-1.5 rounded-full text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            {tAnalytics("tabPerformance")}
          </Link>
          <Link
            href={`?tab=workforce${businessQuery}`}
            className="px-4 py-1.5 rounded-full text-sm font-medium bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
          >
            {tAnalytics("tabWorkforce")}
          </Link>
        </div>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value="workforce" />
        <input type="hidden" name="business" value={activeBusiness.id} />
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t("anPeriodLabel")}
          <select name="period" defaultValue={kind} className={field}>
            <option value="7d">{t("anRange7d")}</option>
            <option value="30d">{t("anRange30d")}</option>
            <option value="month">{t("anRangeMonth")}</option>
            <option value="custom">{t("anRangeCustom")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t("anFromLabel")}
          <input type="date" name="from" defaultValue={kind === "custom" ? from : ""} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t("anToLabel")}
          <input type="date" name="to" defaultValue={kind === "custom" ? to : ""} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          {t("rsBranchLabel")}
          <select name="branch" defaultValue={branchFilter} className={field}>
            <option value="">{t("rsAllBranches")}</option>
            {branches
              .filter((b) => b.status === "active")
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
          </select>
        </label>
        <button type="submit" className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90">
          {t("rsApplyFilter")}
        </button>
      </form>

      {invalid && <p className="text-sm font-medium text-amber-700 dark:text-amber-300">{t("anRangeInvalid")}</p>}
      {truncated && <p className="text-sm font-medium text-amber-700 dark:text-amber-300">{t("anTruncated", { count: SHIFT_LIMIT })}</p>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
        {cards.map((c, idx) => (
          <div
            key={c.label}
            className={`rounded-[22px] border p-4 sm:p-5 ${
              idx === 0
                ? "border-transparent bg-primary text-primary-foreground"
                : idx === cards.length - 1
                ? "border-transparent bg-zinc-950 text-white dark:bg-zinc-900 dark:text-zinc-100"
                : "border-border bg-card text-card-foreground"
            }`}
          >
            <p className={`text-xs font-medium ${idx === 0 || idx === cards.length - 1 ? "text-current/75" : "text-muted-foreground"}`}>{c.label}</p>
            <p className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums">{c.value}</p>
          </div>
        ))}
      </div>

      {(showOrders || showRental) && (
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("anBusinessTitle")}</h2>
            <p className="text-xs text-muted-foreground">{t("anBranchNote")}</p>
          </div>
          {businessTruncated && (
            <p className="text-sm font-medium text-amber-700 dark:text-amber-300">{t("anBusinessTruncated", { count: SHIFT_LIMIT })}</p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
            {showOrders && (
              <>
                <StatCard label={t("anOrders")} value={orderCount} format="count" tone="orange" />
                <StatCard label={t("anGrossSales")} value={grossSales} format="money" currency={orderCurrency} />
              </>
            )}
            {showRental && (
              <>
                <StatCard label={t("anRentalRevenue")} value={rentalRevenue} format="money" currency="USD" tone={showOrders ? "neutral" : "orange"} />
                <StatCard label={t("anBookingsCreated")} value={bookingsCreated} format="count" />
                <StatCard label={t("anPickups")} value={pickups} format="count" />
                <StatCard label={t("anReturns")} value={returns} format="count" tone="dark" />
              </>
            )}
          </div>
        </section>
      )}

      {shifts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("anNoData")}</p>
      ) : (
        <>
          <section>
            <h2 className="mb-2.5 text-base font-semibold text-foreground">{t("anByBranch")}</h2>
            <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">{t("rsBranchLabel")}</th>
                    <th className="px-4 py-3">{t("anColHours")}</th>
                    <th className="px-4 py-3">{t("anColShifts")}</th>
                    <th className="px-4 py-3">{t("anColCancelled")}</th>
                  </tr>
                </thead>
                <tbody>
                  {branchRowsOut.map(([id, a]) => (
                    <tr key={id} className="border-t border-border">
                      <td className="px-4 py-3 font-semibold text-foreground">{branchName(id)}</td>
                      <td className="px-4 py-3 tabular-nums">{hours(a.minutes)}</td>
                      <td className="px-4 py-3 tabular-nums">{a.shifts}</td>
                      <td className="px-4 py-3 tabular-nums">{a.cancelled}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="mb-2.5 text-base font-semibold text-foreground">{t("anByStaff")}</h2>
            <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">{t("rsStaffColumn")}</th>
                    <th className="px-4 py-3">{t("anColHours")}</th>
                    <th className="px-4 py-3">{t("anColShifts")}</th>
                    <th className="px-4 py-3">{t("anColCancelled")}</th>
                  </tr>
                </thead>
                <tbody>
                  {staffRowsOut.map(([id, a]) => (
                    <tr key={id} className="border-t border-border">
                      <td className="px-4 py-3 font-semibold text-foreground">{staffName.get(id) ?? "-"}</td>
                      <td className="px-4 py-3 tabular-nums">{hours(a.minutes)}</td>
                      <td className="px-4 py-3 tabular-nums">{a.shifts}</td>
                      <td className="px-4 py-3 tabular-nums">{a.cancelled}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

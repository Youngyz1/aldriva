"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  IconAlertCircle,
  IconArrowRight,
  IconQrcode,
  IconRefresh,
  IconShieldCheck,
  IconUserCheck,
  IconUsers,
} from "@tabler/icons-react";
import type { OperationalMetrics } from "@/lib/event-metrics";
import type { AuditLogEntry } from "@/lib/event-audit";
import { CountUpMetric } from "@/components/dashboard/overview/CountUpMetric";

export interface StaffOnDutyMember {
  id: string;
  name: string;
  role: string;
  roleLabel: string | null;
  positionLabel: string | null;
}

interface Props {
  eventId: string;
  initialMetrics: OperationalMetrics;
  initialAudit: AuditLogEntry[];
  staffOnDuty: StaffOnDutyMember[];
}

export default function OperationsDashboardClient({
  eventId,
  initialMetrics,
  initialAudit,
  staffOnDuty,
}: Props) {
  const t = useTranslations("Overview.eventOperations");
  const locale = useLocale();
  const [metrics, setMetrics] = useState<OperationalMetrics>(initialMetrics);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(initialAudit);
  const [loading, setLoading] = useState(false);

  const fetchLatest = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/events/${eventId}/operations?include_audit=true`);
      if (res.ok) {
        const data = await res.json();
        if (data.metrics) setMetrics(data.metrics);
        if (data.auditHistory) setAuditLogs(data.auditHistory);
      }
    } catch (err) {
      console.warn("Failed to refresh operational metrics:", err);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  const { seating, checkin, alerts } = metrics;
  const seatsFilled = seating.assigned + seating.sold;
  const hourly = checkin.hourly_velocity ?? [];
  const maxHourly = Math.max(...hourly.map((h) => h.count), 1);

  const formatRole = (member: StaffOnDutyMember) => {
    if (member.roleLabel) return member.roleLabel;
    if (member.role === "owner") return t("roleOwner");
    if (member.role === "event_manager" || member.role === "manager") return t("roleManager");
    return t("roleScanner");
  };

  return (
    <div className="w-full space-y-5 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {t("title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={fetchLatest}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50 sm:text-sm"
          >
            <IconRefresh className={`h-4 w-4 ${loading ? "animate-spin text-primary" : ""}`} />
            <span>{loading ? t("refreshing") : t("refresh")}</span>
          </button>
          <Link
            href={`/dashboard/events/${eventId}/scan`}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
          >
            <IconQrcode className="h-4 w-4" />
            <span>{t("openScanner")}</span>
          </Link>
        </div>
      </div>

      {/* Operational Alerts (skip revenue/RSVP alerts) */}
      {alerts && alerts.length > 0 && (
        <div className="space-y-2.5">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className={`flex items-start gap-3 rounded-[22px] border p-4 ${
                alert.level === "critical"
                  ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300"
                  : alert.level === "warning"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  : "border-border bg-card text-foreground"
              }`}
            >
              <IconAlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider">{alert.title}</h3>
                <p className="mt-0.5 text-xs">{alert.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 3 Door KPI Tiles: Checked in, Still to arrive, Seats filled */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Checked in (orange primary) */}
        <Link
          href={`/dashboard/events/${eventId}/checkins`}
          className="flex flex-col justify-between rounded-[22px] bg-primary p-5 text-primary-foreground transition hover:opacity-95"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary-foreground/80">
              {t("checkedIn")}
            </span>
            <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold tabular-nums">
              {checkin.attendance_rate}%
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={checkin.total_checked_in} format="count" />
          </p>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/20">
            <div
              className="h-full rounded-full bg-white transition-all duration-500"
              style={{ width: `${Math.min(checkin.attendance_rate, 100)}%` }}
            />
          </div>
        </Link>

        {/* Still to arrive (dark contrast) */}
        <Link
          href={`/dashboard/events/${eventId}/checkins`}
          className="flex flex-col justify-between rounded-[22px] bg-zinc-950 p-5 text-white transition hover:bg-zinc-900 dark:bg-zinc-900 dark:ring-1 dark:ring-border"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t("stillToArrive")}
          </span>
          <p className="mt-3 text-3xl font-bold tracking-tight tabular-nums">
            <CountUpMetric value={checkin.not_arrived} format="count" />
          </p>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-primary transition-all duration-500"
              style={{
                width: `${Math.max(0, Math.min(100 - checkin.attendance_rate, 100))}%`,
              }}
            />
          </div>
        </Link>

        {/* Seats filled (neutral card) */}
        <Link
          href={`/dashboard/events/${eventId}/seating`}
          className="flex flex-col justify-between rounded-[22px] border border-border bg-card p-5 text-card-foreground transition hover:border-primary/40"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("seatsFilled")}
            </span>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-foreground">
              {seating.utilization_percentage}%
            </span>
          </div>
          <p className="mt-3 text-3xl font-bold tracking-tight tabular-nums">
            {seating.total_seats > 0 ? (
              <>
                <CountUpMetric value={seatsFilled} format="count" />
                <span className="ml-1.5 text-base font-medium text-muted-foreground">
                  / {seating.total_seats}
                </span>
              </>
            ) : (
              "—"
            )}
          </p>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all duration-500"
              style={{ width: `${Math.min(seating.utilization_percentage, 100)}%` }}
            />
          </div>
        </Link>
      </div>

      {/* Main grid: Arrivals over time + Live check-in list */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Arrivals over time */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t("arrivalsOverTime")}</h2>
            <p className="text-xs text-muted-foreground">{t("arrivalsOverTimeSub")}</p>
          </div>

          {hourly.length === 0 ? (
            <div className="flex h-44 items-center justify-center text-sm text-muted-foreground">
              {t("noArrivalsYet")}
            </div>
          ) : (
            <div className="mt-6 flex h-44 items-end gap-2 sm:gap-3">
              {hourly.map((bucket) => {
                const pct =
                  bucket.count > 0 ? Math.max(10, Math.round((bucket.count / maxHourly) * 100)) : 4;
                return (
                  <div key={bucket.hour} className="flex flex-1 flex-col items-center gap-2">
                    <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                      {bucket.count > 0 ? bucket.count : ""}
                    </span>
                    <div className="flex h-32 w-full items-end">
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t-xl transition-all ${
                          bucket.count > 0 ? "bg-primary" : "bg-muted"
                        }`}
                      />
                    </div>
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {bucket.hour}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Live check-in list */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <h2 className="text-base font-semibold text-foreground">{t("liveCheckinList")}</h2>
            <Link
              href={`/dashboard/events/${eventId}/checkins`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("viewFullRoster")}</span>
              <IconArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {checkin.recent_checkins.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("noCheckinsYet")}
            </p>
          ) : (
            <div className="divide-y divide-border">
              {checkin.recent_checkins.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      <IconUserCheck className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">
                          {item.guest_or_buyer_name}
                        </span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {item.tier_name}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {item.seat_label || t("generalAdmission")}
                      </p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {t("verified")}
                    </span>
                    <p className="text-[11px] text-muted-foreground">
                      {new Intl.DateTimeFormat(locale, {
                        hour: "numeric",
                        minute: "2-digit",
                      }).format(new Date(item.checked_in_at))}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom grid: Staff on duty + Existing activity history */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Staff on duty */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h2 className="text-base font-semibold text-foreground">{t("staffOnDuty")}</h2>
              <p className="text-xs text-muted-foreground">{t("staffOnDutySub")}</p>
            </div>
            <Link
              href={`/dashboard/events/${eventId}/team`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              <span>{t("manageTeam")}</span>
              <IconArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {staffOnDuty.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noStaffAssigned")}</p>
          ) : (
            <div className="divide-y divide-border">
              {staffOnDuty.map((member) => (
                <div key={member.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
                      <IconUsers className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{member.name}</p>
                      {member.positionLabel && (
                        <p className="truncate text-xs text-muted-foreground">
                          {member.positionLabel}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {formatRole(member)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Existing activity history */}
        <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2">
              <IconShieldCheck className="h-4 w-4 text-muted-foreground" />
              <h2 className="text-base font-semibold text-foreground">{t("activityHistory")}</h2>
            </div>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t("appendOnly")}
            </span>
          </div>

          {auditLogs.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("noAuditLogs")}</p>
          ) : (
            <div className="mt-2 max-h-80 divide-y divide-border overflow-y-auto pr-1">
              {auditLogs.map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {log.action.replace(/_/g, " ").toUpperCase()}
                    </p>
                    <p className="mt-0.5 truncate text-muted-foreground">
                      {log.actor_name || log.actor_role}
                      {log.target_type ? ` · ${log.target_type}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {new Intl.DateTimeFormat(locale, {
                      hour: "numeric",
                      minute: "2-digit",
                    }).format(new Date(log.created_at))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

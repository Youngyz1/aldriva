"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from 'next-intl';
import { IconLoader2 as Loader2 } from "@tabler/icons-react";
import DashboardPageHeader from "@/components/dashboard/DashboardPageHeader";
import DashboardStatsCards from "@/components/dashboard/DashboardStatsCards";
import DashboardToolbar from "@/components/dashboard/DashboardToolbar";
import DashboardTableCard from "@/components/dashboard/DashboardTableCard";
import DashboardDrawer from "@/components/dashboard/DashboardDrawer";
import DashboardEmptyState from "@/components/dashboard/DashboardEmptyState";
import RowActionsMenu from "@/components/dashboard/RowActionsMenu";
import { DashboardBulkActionButton } from "@/components/dashboard/DashboardBulkActions";
import AdminConfirmDialog from "@/components/admin/AdminConfirmDialog";
import { formatAdminDate, formatAdminMoney } from "@/lib/admin-query";
import { formatDisplayDate } from "@/lib/format-date";
import {
  canSelectDashboardEventForBulk,
  getDashboardEventActionIds,
} from "@/lib/dashboard-event-actions";
import { useDashboardParams } from "@/hooks/use-dashboard-params";
import { useDashboardExport } from "@/hooks/use-dashboard-export";
import { CreateInvitationButton } from "@/components/events/CreateInvitationButton";
import { isUntouchedInvitationDraft } from "@/lib/invitation-events";
import { convertToInvitationEvent } from "@/lib/actions/invitation-events";
import type { DashboardEventDetail, DashboardEventRow, DashboardEventStats } from "@/types/dashboard-management";

const BULK_ACTIONS = [
  { id: "publish", label: "Publish" },
  { id: "unpublish", label: "Unpublish" },
  { id: "delete", label: "Delete", variant: "danger" as const },
  { id: "export", label: "Export" },
];

const statusBadge: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  approved: "bg-emerald-100 text-emerald-700",
  rejected: "bg-red-100 text-red-600",
  draft: "bg-zinc-200 text-zinc-700",
};

const visibilityBadge: Record<string, string> = {
  public: "bg-blue-100 text-blue-700",
  private: "bg-zinc-100 text-zinc-600",
};

const kindBadge: Record<string, string> = {
  public: "bg-sky-100 text-sky-700",
  invitation: "bg-violet-100 text-violet-700",
};

function EventsClientInner() {
  const t = useTranslations('Events');
  const tCommon = useTranslations('Common');
  const { page, perPage, search, updateParams, getParam, buildQueryString } = useDashboardParams();

  const statusLabel = useCallback(
    (value: string) => {
      if (value === "approved") return t("status.published");
      if (value === "pending") return t("status.pending");
      if (value === "draft") return t("status.draft");
      return value;
    },
    [t]
  );
  const { exporting, exportCsv } = useDashboardExport();

  const status = getParam("status");
  const visibility = getParam("visibility");
  const kind = getParam("kind");
  const date = getParam("date");
  const sort = getParam("sort", "newest");

  const [rows, setRows] = useState<DashboardEventRow[]>([]);
  const [stats, setStats] = useState<DashboardEventStats | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drawerEvent, setDrawerEvent] = useState<DashboardEventDetail | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DashboardEventRow | DashboardEventDetail | null>(null);
  const [convertTarget, setConvertTarget] = useState<DashboardEventRow | null>(null);
  const [convertError, setConvertError] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const queryString = useMemo(
    () =>
      buildQueryString({
        status: status !== "all" ? status : undefined,
        visibility: visibility !== "all" ? visibility : undefined,
        kind: kind !== "all" ? kind : undefined,
        date: date !== "all" ? date : undefined,
        sort: sort !== "newest" ? sort : undefined,
      }),
    [buildQueryString, status, visibility, kind, date, sort]
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/dashboard/events?${queryString}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load events.");
      setRows(data.events ?? []);
      setStats(data.stats ?? null);
      setTotal(data.total ?? 0);
      setTotalPages(data.total_pages ?? 1);
      setSelected(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events.");
    } finally {
      setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  async function openDrawer(id: string) {
    setDrawerLoading(true);
    setDrawerEvent(null);
    try {
      const res = await fetch(`/api/dashboard/events/${id}`);
      const data = await res.json();
      if (res.ok) setDrawerEvent(data.event ?? null);
    } finally {
      setDrawerLoading(false);
    }
  }

  async function bulkAction(action: string) {
    if (action === "export") {
      const params = new URLSearchParams(queryString);
      params.delete("page");
      params.delete("per_page");
      const ok = await exportCsv(`/api/dashboard/events/export?${params}`, "events-export.csv");
      if (!ok) setError("Failed to export CSV.");
      setConfirmAction(null);
      return;
    }

    setWorking("bulk");
    setError("");
    setNotice("");
    const res = await fetch("/api/dashboard/events/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [...selected], action }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error ?? "Bulk action failed.");
    else {
      const updated = Number(data.updated ?? data.count ?? 0);
      const skipped = Number(data.skipped ?? 0);
      if (action === "publish") {
        if (data.status === "pending") {
          if (updated > 0 && skipped > 0) {
            setNotice(`${updated} event(s) submitted for review. ${skipped} skipped (only draft public events can be submitted).`);
          } else if (updated > 0) {
            setNotice(`${updated} event(s) submitted for review.`);
          } else {
            setNotice(`No events submitted for review (${skipped} skipped — only draft public events can be submitted).`);
          }
        } else {
          setNotice(
            skipped > 0
              ? `${updated} event(s) published. ${skipped} skipped.`
              : `${updated} event(s) published.`
          );
        }
      } else if (action === "unpublish") {
        setNotice(
          skipped > 0
            ? `${updated} event(s) moved to draft. ${skipped} skipped.`
            : `${updated} event(s) moved to draft.`
        );
      } else if (action === "delete") {
        setNotice(`${updated} event(s) deleted.`);
      }
      setConfirmAction(null);
      await fetchData();
    }
    setWorking(null);
  }

  async function handleExport() {
    const params = new URLSearchParams(queryString);
    params.delete("page");
    params.delete("per_page");
    const ok = await exportCsv(`/api/dashboard/events/export?${params}`, "events-export.csv");
    if (!ok) setError("Failed to export CSV.");
  }

  async function deleteEvent() {
    if (!deleteTarget) return;

    setWorking(`delete:${deleteTarget.id}`);
    setError("");

    try {
      const res = await fetch(`/api/dashboard/events/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "Delete failed.");
        return;
      }

      setDeleteTarget(null);
      if (drawerEvent?.id === deleteTarget.id) {
        setDrawerEvent(null);
      }
      await fetchData();
    } finally {
      setWorking(null);
    }
  }

  async function convertEvent() {
    if (!convertTarget) return;

    setWorking(`convert:${convertTarget.id}`);
    setConvertError("");

    try {
      const result = await convertToInvitationEvent(convertTarget.id);
      if (!result.ok) {
        setConvertError(result.error ?? "Conversion failed.");
        return;
      }
      setConvertTarget(null);
      await fetchData();
    } finally {
      setWorking(null);
    }
  }

  const selectableRows = useMemo(() => rows.filter(canSelectDashboardEventForBulk), [rows]);
  const allSelected = selectableRows.length > 0 && selectableRows.every((r) => selected.has(r.id));

  function toggleAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(selectableRows.map((r) => r.id)));
  }

  function toggleOne(row: DashboardEventRow) {
    if (!canSelectDashboardEventForBulk(row)) return;

    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  const statItems = stats
    ? [
        { label: "Total Events", value: stats.total },
        { label: "Published", value: stats.published },
        { label: "Draft", value: stats.draft },
        { label: "Tickets Sold", value: stats.tickets_sold },
        { label: "Revenue", value: formatAdminMoney(stats.revenue) },
      ]
    : [];
  const drawerActionIds = drawerEvent ? getDashboardEventActionIds(drawerEvent.user_role) : [];

  return (
    <div className="space-y-4 sm:space-y-6">
      <DashboardPageHeader
        title={t('title')}
        description="Manage events, tickets sold, and revenue across your organizer profiles."
        action={
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <CreateInvitationButton className="px-4 py-3" />
            <Link
              href="/dashboard/events/new"
              className="shrink-0 rounded-xl bg-orange-600 px-5 py-3 text-sm font-black text-white hover:bg-orange-700"
            >
              + {t('createEvent')}
            </Link>
          </div>
        }
      />

      {stats && <DashboardStatsCards items={statItems} />}

      <DashboardToolbar
        search={search}
        searchPlaceholder={t('searchPlaceholder')}
        onSearchChange={(v) => updateParams({ search: v || null })}
        filters={[
          {
            id: "status",
            label: tCommon('status'),
            value: status,
            options: [
              { value: "all", label: "All Statuses" },
              { value: "published", label: t('status.published') },
              { value: "draft", label: t('status.draft') },
              { value: "rejected", label: t('status.rejected') },
            ],
            onChange: (v) => updateParams({ status: v === "all" ? null : v }),
          },
          {
            id: "visibility",
            label: "Visibility",
            value: visibility,
            options: [
              { value: "all", label: "All" },
              { value: "public", label: "Public" },
              { value: "private", label: "Private" },
            ],
            onChange: (v) => updateParams({ visibility: v === "all" ? null : v }),
          },
          {
            id: "kind",
            label: "Kind",
            value: kind,
            options: [
              { value: "all", label: "All Kinds" },
              { value: "public", label: "Public" },
              { value: "invitation", label: "Invitation" },
            ],
            onChange: (v) => updateParams({ kind: v === "all" ? null : v }),
          },
          {
            id: "date",
            label: tCommon('date'),
            value: date,
            options: [
              { value: "all", label: "All Time" },
              { value: "today", label: "Today" },
              { value: "week", label: "This Week" },
              { value: "month", label: "This Month" },
              { value: "year", label: "This Year" },
            ],
            onChange: (v) => updateParams({ date: v === "all" ? null : v }),
          },
        ]}
        sort={{
          id: "sort",
          label: tCommon('sort'),
          value: sort,
          options: [
            { value: "newest", label: "Newest First" },
            { value: "oldest", label: "Oldest First" },
            { value: "alphabetical", label: "Alphabetical" },
            { value: "event_date", label: "Event Date" },
            { value: "most_tickets", label: "Most Tickets" },
            { value: "most_revenue", label: "Most Revenue" },
          ],
          onChange: (v) => updateParams({ sort: v === "newest" ? null : v }),
        }}
        selectedCount={selected.size}
        bulkActions={
          <>
            {BULK_ACTIONS.map((action) => (
              <DashboardBulkActionButton
                key={action.id}
                label={action.label}
                variant={action.variant}
                onClick={() => setConfirmAction(action.id)}
              />
            ))}
          </>
        }
        onExport={handleExport}
        exporting={exporting}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
      />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-sm font-semibold text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-5 py-3 text-sm font-semibold text-zinc-800">
          {notice}
        </div>
      )}

      <DashboardTableCard
        loading={loading}
        page={page}
        totalPages={totalPages}
        perPage={perPage}
        total={total}
        onPageChange={(p) => updateParams({ page: String(p) })}
        onPerPageChange={(n) => updateParams({ per_page: String(n), page: "1" })}
        isEmpty={rows.length === 0}
        empty={
          <DashboardEmptyState
            title={t('empty')}
            description="Create your first event to start selling tickets."
            actionLabel={t('createEvent')}
            actionHref="/dashboard/events/new"
            secondaryAction={<CreateInvitationButton label="Or create an invitation" />}
          />
        }
      >
        {/* Mobile: Stacked cards view */}
        <div className="sm:hidden divide-y divide-zinc-100">
          {rows.map((row) => {
            const actionIds = getDashboardEventActionIds(row.user_role);
            const canSelect = canSelectDashboardEventForBulk(row);
            const isSelected = selected.has(row.id);

            return (
              <div key={row.id} className="p-4 space-y-3 bg-white">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {canSelect && (
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleOne(row)}
                        className="mt-1 rounded border-zinc-300 shrink-0"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => openDrawer(row.id)}
                      className="text-left font-black text-zinc-900 hover:text-orange-700 text-sm leading-snug line-clamp-2"
                    >
                      {isUntouchedInvitationDraft(row) ? "Draft invitation" : row.title}
                    </button>
                  </div>
                  <div className="shrink-0">
                    <RowActionsMenu
                      ariaLabel={`Actions for ${row.title}`}
                      items={[
                        ...(actionIds.includes("checkins")
                          ? [{ key: "checkins", label: "Check-Ins", href: `/dashboard/events/${row.id}/checkins` }]
                          : []),
                        ...(actionIds.includes("scan")
                          ? [{ key: "scan", label: "Scan", href: `/dashboard/events/${row.id}/scan` }]
                          : []),
                        ...(actionIds.includes("team")
                          ? [{ key: "team", label: "Team", href: `/dashboard/events/${row.id}/team` }]
                          : []),
                        ...(actionIds.includes("edit")
                          ? [{ key: "edit", label: "Edit", href: `/events/edit/${row.id}` }]
                          : []),
                        ...(row.kind === "public" && row.has_invitation_page
                          ? [{
                              key: "convert",
                              label: "Convert to invitation",
                              onSelect: () => { setConvertTarget(row); setConvertError(""); },
                            }]
                          : []),
                        ...(actionIds.includes("delete")
                          ? [{
                              key: "delete",
                              label: "Delete",
                              destructive: true,
                              onSelect: () => setDeleteTarget(row),
                            }]
                          : []),
                      ]}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${statusBadge[row.status] ?? statusBadge.pending}`}>
                    {statusLabel(row.status)}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${kindBadge[row.kind ?? "public"] ?? kindBadge.public}`}>
                    {row.kind === "invitation" ? "Invitation" : "Public"}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${visibilityBadge[row.visibility] ?? visibilityBadge.public}`}>
                    {row.visibility}
                  </span>
                  <span className="text-zinc-500 font-medium ml-1">
                    {formatDisplayDate(row.event_date)}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-1 text-xs text-zinc-500 border-t border-zinc-100">
                  <span>Tickets: <strong className="text-zinc-900 font-bold">{row.ticket_count}</strong></span>
                  <span>Revenue: <strong className="text-emerald-700 font-bold">{formatAdminMoney(row.revenue)}</strong></span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop: Full scrollable table */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50/80 text-xs font-black uppercase tracking-wide text-zinc-400">
              <tr>
                <th className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={selectableRows.length === 0}
                    className="rounded border-zinc-300 disabled:opacity-40"
                  />
                </th>
                <th className="py-3 pr-4">Title</th>
                <th className="py-3 pr-4">Date</th>
                <th className="py-3 pr-4">Status</th>
                <th className="py-3 pr-4">Kind</th>
                <th className="py-3 pr-4">Visibility</th>
                <th className="py-3 pr-4">Tickets</th>
                <th className="py-3 pr-4">Revenue</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rows.map((row) => {
                const actionIds = getDashboardEventActionIds(row.user_role);
                const canSelect = canSelectDashboardEventForBulk(row);

                return (
                  <tr key={row.id} className="hover:bg-zinc-50/70">
                    <td className="px-4 py-3">
                      {canSelect ? (
                        <input
                          type="checkbox"
                          checked={selected.has(row.id)}
                          onChange={() => toggleOne(row)}
                          className="rounded border-zinc-300"
                        />
                      ) : (
                        <span className="block h-4 w-4" aria-hidden="true" />
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <button
                        type="button"
                        onClick={() => openDrawer(row.id)}
                        className="font-black text-zinc-900 hover:text-violet-700 hover:underline"
                      >
                        {isUntouchedInvitationDraft(row) ? "Draft invitation" : row.title}
                      </button>
                    </td>
                    <td className="py-3 pr-4 text-zinc-500">{formatDisplayDate(row.event_date)}</td>
                    <td className="py-3 pr-4">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-black uppercase ${statusBadge[row.status] ?? statusBadge.pending}`}>
                        {statusLabel(row.status)}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-black uppercase ${kindBadge[row.kind ?? "public"] ?? kindBadge.public}`}>
                        {row.kind === "invitation" ? "Invitation" : "Public"}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-black uppercase ${visibilityBadge[row.visibility] ?? visibilityBadge.public}`}>
                        {row.visibility}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-black text-zinc-900">{row.ticket_count}</td>
                    <td className="py-3 pr-4 font-black text-emerald-700">{formatAdminMoney(row.revenue)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {actionIds.length === 1 && actionIds[0] === "scan" ? (
                          <Link
                            href={`/dashboard/events/${row.id}/scan`}
                            className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-black text-white hover:bg-orange-700 shadow-sm"
                          >
                            Scan Tickets
                          </Link>
                        ) : (
                          <RowActionsMenu
                            ariaLabel={`Actions for ${row.title}`}
                            items={[
                              ...(actionIds.includes("checkins")
                                ? [{ key: "checkins", label: "Check-Ins", href: `/dashboard/events/${row.id}/checkins` }]
                                : []),
                              ...(actionIds.includes("scan")
                                ? [{ key: "scan", label: "Scan", href: `/dashboard/events/${row.id}/scan` }]
                                : []),
                              ...(actionIds.includes("team")
                                ? [{ key: "team", label: "Team", href: `/dashboard/events/${row.id}/team` }]
                                : []),
                              ...(actionIds.includes("edit")
                                ? [{ key: "edit", label: "Edit", href: `/events/edit/${row.id}` }]
                                : []),
                              ...(row.kind === "public" && row.has_invitation_page
                                ? [{
                                    key: "convert",
                                    label: "Convert to invitation",
                                    onSelect: () => { setConvertTarget(row); setConvertError(""); },
                                  }]
                                : []),
                              ...(actionIds.includes("delete")
                                ? [{
                                    key: "delete",
                                    label: "Delete",
                                    destructive: true,
                                    onSelect: () => setDeleteTarget(row),
                                  }]
                                : []),
                            ]}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DashboardTableCard>

      <DashboardDrawer
        open={drawerEvent !== null || drawerLoading}
        onClose={() => { setDrawerEvent(null); setDrawerLoading(false); }}
        title={drawerEvent?.title ?? "Event"}
        subtitle={drawerEvent?.organizer_name}
        width="xl"
        footer={
          drawerEvent && (
            <div className="flex flex-wrap gap-2">
              {drawerActionIds.length === 1 && drawerActionIds[0] === "scan" ? (
                <Link
                  href={`/dashboard/events/${drawerEvent.id}/scan`}
                  className="rounded-xl bg-orange-600 px-4 py-2 text-sm font-black text-white hover:bg-orange-700"
                >
                  📷 Launch Door Scanner
                </Link>
              ) : (
                <>
                  {drawerActionIds.includes("checkins") && (
                    <Link
                      href={`/dashboard/events/${drawerEvent.id}/checkins`}
                      className="rounded-xl border border-zinc-200 px-4 py-2 text-sm font-black text-zinc-700 hover:bg-white"
                    >
                      Check-Ins & Roster
                    </Link>
                  )}
                  {drawerActionIds.includes("scan") && (
                    <Link
                      href={`/dashboard/events/${drawerEvent.id}/scan`}
                      className="rounded-xl bg-orange-600 px-4 py-2 text-sm font-black text-white hover:bg-orange-700"
                    >
                      Door Scanner
                    </Link>
                  )}
                  {drawerActionIds.includes("team") && (
                    <Link
                      href={`/dashboard/events/${drawerEvent.id}/team`}
                      className="rounded-xl border border-zinc-200 px-4 py-2 text-sm font-black text-zinc-700 hover:bg-white"
                    >
                      Team & Staff
                    </Link>
                  )}
                  {drawerActionIds.includes("edit") && drawerActionIds.includes("delete") && (
                    <>
                      <Link
                        href={`/events/edit/${drawerEvent.id}`}
                        className="rounded-xl border border-orange-200 px-4 py-2 text-sm font-black text-orange-700 hover:bg-orange-50"
                      >
                        Edit Event
                      </Link>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(drawerEvent)}
                        className="rounded-xl border border-red-200 px-4 py-2 text-sm font-black text-red-700 hover:bg-red-50"
                      >
                        Delete Event
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )
        }
      >
        {drawerLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
          </div>
        ) : drawerEvent ? (
          <div className="space-y-6">
            <section className="grid grid-cols-2 gap-3">
              {[
                ["Status", statusLabel(drawerEvent.status)],
                ["Visibility", drawerEvent.visibility],
                ["Tickets", drawerEvent.ticket_count],
                ["Revenue", formatAdminMoney(drawerEvent.revenue)],
                ["Date", formatAdminDate(drawerEvent.event_date)],
                ["Location", drawerEvent.city ?? "—"],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl bg-zinc-50 p-3 ring-1 ring-zinc-200/70">
                  <p className="text-[10px] font-black uppercase tracking-wider text-zinc-400">{label}</p>
                  <p className="mt-1 font-black capitalize text-zinc-950">{value}</p>
                </div>
              ))}
            </section>
            {drawerEvent.description && (
              <section>
                <h3 className="text-xs font-black uppercase tracking-wider text-zinc-400">Description</h3>
                <p className="mt-2 text-sm font-semibold text-zinc-700">{drawerEvent.description}</p>
              </section>
            )}
          </div>
        ) : null}
      </DashboardDrawer>

      <AdminConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title={`Bulk ${BULK_ACTIONS.find((a) => a.id === confirmAction)?.label ?? "Action"}`}
        description={`Apply this action to ${selected.size} selected event(s)?`}
        confirmLabel={BULK_ACTIONS.find((a) => a.id === confirmAction)?.label ?? "Confirm"}
        onConfirm={() => confirmAction && bulkAction(confirmAction)}
        loading={working === "bulk"}
        variant={confirmAction === "delete" ? "danger" : "default"}
      />

      <AdminConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={deleteTarget?.kind === "invitation" ? "Delete Invitation" : "Delete Event"}
        description={
          deleteTarget?.kind === "invitation"
            ? `Delete this invitation${deleteTarget?.title && deleteTarget.title !== "Untitled invitation" ? ` ("${deleteTarget.title}")` : ""}? Its page, share link, guest list and RSVP records are removed with it. Invitations never take payments, so nothing financial is affected.`
            : `Delete "${deleteTarget?.title ?? "this event"}"? Events with paid, pending, or refunded ticket orders are blocked to preserve payment history.`
        }
        confirmLabel="Delete"
        onConfirm={deleteEvent}
        loading={deleteTarget ? working === `delete:${deleteTarget.id}` : false}
        variant="danger"
      />

      <AdminConfirmDialog
        open={convertTarget !== null}
        onOpenChange={(open) => { if (!open) { setConvertTarget(null); setConvertError(""); } }}
        title="Convert to invitation event"
        description={`Remove "${convertTarget?.title ?? "this event"}" from public discovery? It becomes a private invitation event (guests, RSVP and seating keep working; ticket sales stop). Blocked when tickets were sold.${convertError ? ` ${convertError}` : ""}`}
        confirmLabel="Convert"
        onConfirm={convertEvent}
        loading={convertTarget ? working === `convert:${convertTarget.id}` : false}
      />
    </div>
  );
}

export default function EventsClient() {
  return (
    <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-violet-500" /></div>}>
      <EventsClientInner />
    </Suspense>
  );
}

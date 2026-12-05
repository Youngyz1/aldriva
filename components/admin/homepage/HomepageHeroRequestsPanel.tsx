"use client";

import { useCallback, useEffect, useState } from "react";
import type { HomepageHeroRequest } from "@/lib/homepage-hero-requests";

type RequestsResponse = {
  requests: HomepageHeroRequest[];
  openSlots: number[];
  slotsUnavailable: boolean;
  pendingCount: number;
};

export default function HomepageHeroRequestsPanel({
  initialRequests,
  initialOpenSlots,
  initialPendingCount,
  initialSlotsUnavailable,
  onPendingCountChange,
}: {
  initialRequests: HomepageHeroRequest[];
  initialOpenSlots: number[];
  initialPendingCount: number;
  initialSlotsUnavailable: boolean;
  onPendingCountChange: (count: number) => void;
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [openSlots, setOpenSlots] = useState(initialOpenSlots);
  const [pendingCount, setPendingCount] = useState(initialPendingCount);
  const [slotsUnavailable, setSlotsUnavailable] = useState(initialSlotsUnavailable);
  const [selectedSlots, setSelectedSlots] = useState<Record<string, number>>({});
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const applyResponse = useCallback((data: RequestsResponse) => {
    setRequests(data.requests ?? []);
    setOpenSlots(data.openSlots ?? []);
    setSlotsUnavailable(Boolean(data.slotsUnavailable));
    setPendingCount(data.pendingCount ?? 0);
    onPendingCountChange(data.pendingCount ?? 0);
  }, [onPendingCountChange]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/homepage/requests", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not load promotion requests.");
        return;
      }
      applyResponse(data as RequestsResponse);
      setError("");
    } catch {
      setError("Could not load promotion requests. Try again.");
    } finally {
      setLoading(false);
    }
  }, [applyResponse]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function decide(requestId: string, action: "approve" | "decline") {
    setWorkingId(requestId);
    setError("");
    try {
      const response = await fetch("/api/admin/homepage/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: requestId,
          action,
          slot: selectedSlots[requestId] ?? openSlots[0] ?? null,
          ...(action === "decline" ? { admin_note: declineReasons[requestId] ?? "" } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not update this request.");
        return;
      }
      await refresh();
    } catch {
      setError("Could not update this request. Try again.");
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <section aria-labelledby="homepage-hero-requests-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-zinc-200 pb-4">
        <div>
          <h2 id="homepage-hero-requests-title" className="text-lg font-semibold text-zinc-950">Promotion requests</h2>
          <p className="mt-1 text-sm text-zinc-600">Newest requests first. Approving adds the link to an open homepage slot.</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading} className="min-h-10 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60">
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <p className="text-sm text-zinc-600" aria-live="polite">{pendingCount} pending</p>
      {error && <div role="alert" className="border-l-2 border-red-700 pl-3 text-sm text-red-800">{error}</div>}
      {requests.length === 0 ? (
        <p className="border-t border-zinc-200 py-5 text-sm text-zinc-600">{loading ? "Loading requests…" : "No promotion requests yet."}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
          {requests.map((item) => {
            const pending = item.status === "pending";
            const slot = selectedSlots[item.id] ?? openSlots[0] ?? 0;
            return (
              <li key={item.id} className="py-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-zinc-950">{item.user_name}</p>
                    <a href={item.link_url} target="_blank" rel="noopener noreferrer" className="block max-w-full break-all text-sm font-medium text-zinc-800 underline decoration-zinc-300 underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
                      {item.link_url}
                    </a>
                    <time dateTime={item.created_at} className="block text-xs text-zinc-500">
                      {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.created_at))}
                    </time>
                  </div>
                  <span className="rounded-full border border-zinc-300 px-2.5 py-1 text-xs font-semibold text-zinc-700">
                    {item.status === "pending" ? "Pending" : item.status === "approved" ? "Approved" : "Declined"}
                  </span>
                </div>

                {pending && (
                  <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="w-full sm:max-w-xs">
                      <label htmlFor={`request-slot-${item.id}`} className="mb-1.5 block text-sm font-medium text-zinc-800">Open slot</label>
                      <select
                        id={`request-slot-${item.id}`}
                        value={slot || ""}
                        disabled={slotsUnavailable || openSlots.length === 0 || workingId === item.id || loading}
                        onChange={(event) => setSelectedSlots((current) => ({ ...current, [item.id]: Number(event.target.value) }))}
                        className="min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:bg-zinc-100"
                      >
                        {openSlots.length === 0 ? <option value="">No open slots</option> : openSlots.map((openSlot) => <option key={openSlot} value={openSlot}>Slot {openSlot}</option>)}
                      </select>
                    </div>
                    <div className="w-full sm:max-w-xs">
                      <label htmlFor={`request-reason-${item.id}`} className="mb-1.5 block text-sm font-medium text-zinc-800">Decline reason (optional)</label>
                      <input
                        id={`request-reason-${item.id}`}
                        type="text"
                        maxLength={500}
                        value={declineReasons[item.id] ?? ""}
                        disabled={workingId === item.id}
                        onChange={(event) => setDeclineReasons((current) => ({ ...current, [item.id]: event.target.value }))}
                        className="min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:bg-zinc-100"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void decide(item.id, "approve")} disabled={workingId === item.id || openSlots.length === 0 || slotsUnavailable || loading} className="min-h-10 rounded-md bg-[var(--primary)] px-4 text-sm font-semibold text-white hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50">
                        {workingId === item.id ? "Saving…" : "Approve"}
                      </button>
                      <button type="button" onClick={() => void decide(item.id, "decline")} disabled={workingId === item.id} className="min-h-10 rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50">
                        Decline
                      </button>
                    </div>
                    {slotsUnavailable ? (
                      <p className="text-sm text-amber-800">Could not check open slots. This request stays pending.</p>
                    ) : openSlots.length === 0 ? (
                      <p className="text-sm text-amber-800">No open slots are available. This request stays pending.</p>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

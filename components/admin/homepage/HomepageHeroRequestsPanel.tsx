"use client";

import Image from "next/image";
import { useLocale } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { HomepageHeroRequest } from "@/lib/homepage-hero-requests";
import HomepageHeroManualForm from "@/components/admin/homepage/HomepageHeroManualForm";

type RequestsResponse = {
  requests: HomepageHeroRequest[];
  openSlots: number[];
  slotsUnavailable: boolean;
  pendingCount: number;
};

const copy = {
  en: {
    heading: "Promotion requests",
    description: "Newest requests first. Accepting publishes the page into an open homepage slot.",
    refresh: "Refresh",
    refreshing: "Refreshing…",
    pendingCount: "pending",
    loadError: "Could not load promotion requests.",
    refreshError: "Could not load promotion requests. Try again.",
    updateError: "Could not update this request.",
    updateRetry: "Could not update this request. Try again.",
    loading: "Loading requests…",
    empty: "No promotion requests yet.",
    pending: "Pending",
    accepted: "Accepted — awaiting payment",
    published: "Published",
    declined: "Declined",
    titleEn: "English title",
    titleFr: "French title",
    openSlot: "Open slot",
    noOpenSlots: "No open slots",
    declineReason: "Decline reason (optional)",
    accept: "Accept",
    accepting: "Saving…",
    decline: "Decline",
    slotsError: "Could not check open slots. This request stays pending.",
    slotsEmpty: "No open slots are available. This request stays pending.",
    delete: "Delete request",
    deleteConfirm: "Delete this promotion request?",
    deleteError: "Could not delete this request.",
  },
  fr: {
    heading: "Demandes de promotion",
    description: "Demandes les plus récentes en premier. L’acceptation publie la page dans un emplacement libre de l’accueil.",
    refresh: "Actualiser",
    refreshing: "Actualisation…",
    pendingCount: "en attente",
    loadError: "Impossible de charger les demandes de promotion.",
    refreshError: "Impossible de charger les demandes. Réessayez.",
    updateError: "Impossible de modifier cette demande.",
    updateRetry: "Impossible de modifier cette demande. Réessayez.",
    loading: "Chargement des demandes…",
    empty: "Aucune demande de promotion pour le moment.",
    pending: "En attente",
    accepted: "Acceptée — en attente de paiement",
    published: "Publiée",
    declined: "Refusée",
    titleEn: "Titre en anglais",
    titleFr: "Titre en français",
    openSlot: "Emplacement libre",
    noOpenSlots: "Aucun emplacement libre",
    declineReason: "Motif du refus (facultatif)",
    accept: "Accepter",
    accepting: "Enregistrement…",
    decline: "Refuser",
    slotsError: "Impossible de vérifier les emplacements. La demande reste en attente.",
    slotsEmpty: "Aucun emplacement libre. La demande reste en attente.",
    delete: "Supprimer la demande",
    deleteConfirm: "Supprimer cette demande de promotion ?",
    deleteError: "Impossible de supprimer cette demande.",
  },
} as const;

function statusLabel(status: HomepageHeroRequest["status"], t: { accepted: string; published: string; declined: string; pending: string }) {
  if (status === "accepted") return t.accepted;
  if (status === "published") return t.published;
  if (status === "declined") return t.declined;
  return t.pending;
}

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
  const locale = useLocale() === "fr" ? "fr" : "en";
  const t = copy[locale];
  const manualT = useTranslations("HomepageHeroManual");
  const [requests, setRequests] = useState(initialRequests);
  const [openSlots, setOpenSlots] = useState(initialOpenSlots);
  const [pendingCount, setPendingCount] = useState(initialPendingCount);
  const [slotsUnavailable, setSlotsUnavailable] = useState(initialSlotsUnavailable);
  const [selectedSlots, setSelectedSlots] = useState<Record<string, number>>({});
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const [manualFallbacks, setManualFallbacks] = useState<Record<string, { open: boolean; message: string }>>({});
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
        setError(typeof data.error === "string" ? data.error : t.loadError);
        return;
      }
      applyResponse(data as RequestsResponse);
      setError("");
    } catch {
      setError(t.refreshError);
    } finally {
      setLoading(false);
    }
  }, [applyResponse, t.loadError, t.refreshError]);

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
        if (action === "approve" && data.manualFallbackAvailable) {
          setManualFallbacks((current) => ({
            ...current,
            [requestId]: { open: true, message: typeof data.error === "string" ? data.error : t.updateError },
          }));
          setError("");
        } else {
          setError(typeof data.error === "string" ? data.error : t.updateError);
        }
        return;
      }
      setManualFallbacks((current) => {
        const next = { ...current };
        delete next[requestId];
        return next;
      });
      await refresh();
    } catch {
      setError(t.updateRetry);
    } finally {
      setWorkingId(null);
    }
  }

  async function deleteRequest(requestId: string) {
    if (!window.confirm(t.deleteConfirm)) return;
    setWorkingId(requestId);
    setError("");
    try {
      const response = await fetch(`/api/admin/homepage/requests?id=${encodeURIComponent(requestId)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : t.deleteError);
        return;
      }
      await refresh();
    } catch {
      setError(t.deleteError);
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <section aria-labelledby="homepage-hero-requests-title" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-zinc-200 pb-4">
        <div>
          <h2 id="homepage-hero-requests-title" className="text-lg font-semibold text-zinc-950">{t.heading}</h2>
          <p className="mt-1 text-sm text-zinc-600">{t.description}</p>
        </div>
        <button type="button" onClick={() => void refresh()} disabled={loading} className="min-h-10 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-60">
          {loading ? t.refreshing : t.refresh}
        </button>
      </div>

      <p className="text-sm text-zinc-600" aria-live="polite">{pendingCount} {t.pendingCount}</p>
      {error && <div role="alert" className="border-l-2 border-red-700 pl-3 text-sm text-red-800">{error}</div>}
      {requests.length === 0 ? (
        <p className="border-t border-zinc-200 py-5 text-sm text-zinc-600">{loading ? t.loading : t.empty}</p>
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
                      {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.created_at))}
                    </time>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full border border-zinc-300 px-2.5 py-1 text-xs font-semibold text-zinc-700">{statusLabel(item.status, t)}</span>
                    <button type="button" disabled={workingId === item.id} onClick={() => void deleteRequest(item.id)} className="min-h-9 rounded-md border border-zinc-300 px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:opacity-50">{t.delete}</button>
                  </div>
                </div>

                {(item.request_image_url || item.request_title_en) && (
                  <div className="mt-4 flex max-w-xl items-center gap-4 border-y border-zinc-200 py-3">
                    {item.request_image_url && <Image src={item.request_image_url} alt="" width={144} height={96} unoptimized className="h-20 w-32 shrink-0 rounded-lg object-cover" />}
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold text-zinc-950">{item.request_title_en || ""}</p>
                      {item.request_title_fr && <p className="mt-1 text-zinc-600">{item.request_title_fr}</p>}
                    </div>
                  </div>
                )}

                {pending && (
                  <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="w-full sm:max-w-xs">
                      <label htmlFor={`request-slot-${item.id}`} className="mb-1.5 block text-sm font-medium text-zinc-800">{t.openSlot}</label>
                      <select
                        id={`request-slot-${item.id}`}
                        value={slot || ""}
                        disabled={slotsUnavailable || openSlots.length === 0 || workingId === item.id || loading}
                        onChange={(event) => setSelectedSlots((current) => ({ ...current, [item.id]: Number(event.target.value) }))}
                        className="min-h-10 w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:bg-zinc-100"
                      >
                        {openSlots.length === 0 ? <option value="">{t.noOpenSlots}</option> : openSlots.map((openSlot) => <option key={openSlot} value={openSlot}>Slot {openSlot}</option>)}
                      </select>
                    </div>
                    <div className="w-full sm:max-w-xs">
                      <label htmlFor={`request-reason-${item.id}`} className="mb-1.5 block text-sm font-medium text-zinc-800">{t.declineReason}</label>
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
                        {workingId === item.id ? t.accepting : t.accept}
                      </button>
                      <button type="button" onClick={() => void decide(item.id, "decline")} disabled={workingId === item.id} className="min-h-10 rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] disabled:cursor-not-allowed disabled:opacity-50">
                        {t.decline}
                      </button>
                    </div>
                    {slotsUnavailable ? (
                      <p className="text-sm text-amber-800">{t.slotsError}</p>
                    ) : openSlots.length === 0 ? (
                      <p className="text-sm text-amber-800">{t.slotsEmpty}</p>
                    ) : null}
                  </div>
                )}

                {pending && manualFallbacks[item.id] && (
                  <div className="mt-4 space-y-3 border-l-2 border-orange-600 pl-3">
                    <p className="text-sm text-zinc-700">{manualFallbacks[item.id].message}</p>
                    {!manualFallbacks[item.id].open ? (
                      <button type="button" onClick={() => setManualFallbacks((current) => ({ ...current, [item.id]: { ...current[item.id], open: true } }))} className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
                        {manualT("addPictureManually")}
                      </button>
                    ) : (
                      <>
                        <p className="text-sm text-zinc-600">{manualT("fallbackPrompt")}</p>
                        <HomepageHeroManualForm
                          link={item.link_url}
                          slot={slot}
                          requestId={item.id}
                          onCancel={() => setManualFallbacks((current) => ({ ...current, [item.id]: { ...current[item.id], open: false } }))}
                          onSaved={() => {
                            setManualFallbacks((current) => {
                              const next = { ...current };
                              delete next[item.id];
                              return next;
                            });
                            void refresh();
                          }}
                        />
                      </>
                    )}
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

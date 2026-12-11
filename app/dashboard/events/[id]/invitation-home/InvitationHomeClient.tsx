"use client";

/**
 * Preview-first home for invitation-kind events.
 *
 * The invitation preview is the main item: the real template rendered in
 * the same chrome-free iframe as the builder preview, with a sample
 * guest, no RSVP writes, and the sample QR state labelled as sample
 * (see app/invitation/builder-preview/[eventId]).
 */

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { publishInvitationPage, unpublishInvitationPage } from "@/lib/actions/invitation-page";
import { ShareLinkPanel } from "@/components/invitation/ShareLinkPanel";
import { InvitationPreviewPanel } from "@/components/invitation/InvitationPreviewPanel";

const STATUS_STYLE: Record<string, string> = {
  Published: "bg-emerald-100 text-emerald-700",
  "Unpublished changes": "bg-amber-100 text-amber-700",
  Draft: "bg-zinc-200 text-zinc-700",
};

export function InvitationHomeClient({
  eventId,
  eventTitle,
  hasPage,
  pageStatus,
  hasUnpublishedChanges,
  draftLocale,
  shareEnabled,
  shareUrl,
}: {
  eventId: string;
  eventTitle: string;
  hasPage: boolean;
  pageStatus: string;
  hasUnpublishedChanges: boolean;
  draftLocale: string;
  shareEnabled: boolean;
  shareUrl: string | null;
}) {
  const t = useTranslations("Events");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const status =
    pageStatus === "published" && !hasUnpublishedChanges
      ? "Published"
      : pageStatus === "published"
        ? "Unpublished changes"
        : "Draft";

  async function handlePublishToggle() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result =
        pageStatus === "published"
          ? await unpublishInvitationPage(eventId)
          : await publishInvitationPage(eventId, (draftLocale as "en" | "fr") || "en");
      if (!result.ok) {
        setError(result.error ?? "Could not update publish state.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not update publish state.");
    } finally {
      setBusy(false);
    }
  }

  const builderHref = `/dashboard/events/${eventId}/invitation-page`;
  const guestsHref = `/dashboard/events/${eventId}/guests`;

  return (
    <div className="space-y-6" data-testid="invitation-home">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-wide text-violet-600">Invitation page</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight">{eventTitle}</h1>
          <span
            data-testid="page-status"
            className={cn(
              "mt-2 inline-block rounded-full px-2.5 py-1 text-xs font-black uppercase",
              STATUS_STYLE[status]
            )}
          >
            {status}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`${builderHref}?edit=1`}
            className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-95"
          >
            Edit invitation
          </Link>
          <Link
            href={guestsHref}
            className="rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted"
          >
            Send
          </Link>
          <button
            type="button"
            onClick={handlePublishToggle}
            disabled={busy}
            className="rounded-full border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            {busy ? "Working…" : pageStatus === "published" ? "Unpublish" : "Publish"}
          </button>
        </div>
      </header>

      {error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}

      <ShareLinkPanel
        eventId={eventId}
        initialEnabled={shareEnabled}
        initialUrl={shareUrl}
        published={pageStatus === "published"}
        isInvitationKind
      />

      {!hasPage ? (
        <div
          data-testid="no-page-cta"
          className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-14 text-center"
        >
          <p className="text-xl font-black text-zinc-950">No invitation page yet</p>
          <p className="mx-auto mt-2 max-w-md text-sm font-medium text-zinc-500">
            Choose a template and build the invitation — title, date and venue are collected in the
            form.
          </p>
          <Link
            href={builderHref}
            className="mt-6 inline-block rounded-xl bg-orange-600 px-6 py-3 text-sm font-black text-white hover:bg-orange-700"
          >
            Choose a template & start building
          </Link>
        </div>
      ) : (
        <section aria-label="Invitation preview" className="w-full max-w-full overflow-x-hidden">
          <InvitationPreviewPanel
            iframeSrc={`/invitation/builder-preview/${eventId}?embed=1`}
            title={t("invitationPreviewTitle")}
            caption={t("invitationPreviewGuestCaption")}
          />
        </section>
      )}
    </div>
  );
}

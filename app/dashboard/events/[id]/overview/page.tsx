import { notFound } from "next/navigation";
import Link from "next/link";
import { assertCanManageEvent } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { Button } from "@/components/ui/button";
import { getTranslations } from "next-intl/server";
import { isInvitationEvent } from "@/lib/invitation-events";
import { OverviewShell } from "@/components/dashboard/overview/OverviewShell";
import { StatCard } from "@/components/dashboard/overview/StatCard";

export default async function EventOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("Events");
  const auth = await assertCanManageEvent(id);
  if (!auth.ok) return notFound();

  const admin = createSupabaseAdmin();
  const { data: event } = await admin
    .from("events")
    .select("id, title, slug, event_date, city, status, organizer_id, kind, visibility")
    .eq("id", id)
    .maybeSingle();
  if (!event) return notFound();

  const [{ count: guestCount }, { count: ticketCount }, { data: invitationPage }] = await Promise.all([
    admin.from("guests").select("id", { count: "exact", head: true }).eq("event_id", id),
    admin.from("tickets").select("id", { count: "exact", head: true }).eq("event_id", id),
    admin.from("event_invitation_pages").select("event_id").eq("event_id", id).maybeSingle(),
  ]);
  const hasInvitationPage = Boolean(invitationPage);

  return (
    <OverviewShell workspaceName={event.title}>
      <header className="space-y-1">
        <h1 className="text-xl font-black tracking-tight text-zinc-950">{event.title}</h1>
        <p className="text-sm text-zinc-500">
          {event.city ?? "—"} · {event.event_date ? new Date(event.event_date).toLocaleDateString() : "Date TBA"} · {event.status}
        </p>
      </header>

      <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
        <StatCard
          label="Guests"
          value={guestCount ?? 0}
          format="count"
          href={`/dashboard/events/${id}/guests`}
        />
        <StatCard
          label="Tickets"
          value={ticketCount ?? 0}
          format="count"
          href={`/dashboard/events/${id}/checkins`}
        />
        <StatCard
          label="Door Scanner"
          value="Scanner"
          format="raw"
          hint="Door check-in tool"
          href={`/dashboard/events/${id}/scan`}
        />
      </div>

      <div className="grid gap-x-8 gap-y-6 border-t border-zinc-200 pt-5 sm:grid-cols-2">
        <section className="space-y-3" aria-labelledby="quick-actions-heading">
          <h2 id="quick-actions-heading" className="text-xs font-bold uppercase tracking-wider text-zinc-900">
            Quick actions
          </h2>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`/dashboard/events/${id}/team`}>Team</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`/dashboard/events/${id}/seating`}>Seating</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`/dashboard/events/${id}/operations`}>Operations</Link>
            </Button>
          </div>
        </section>

        {/* Round 4 Rule 1: the Invitation page card renders for
            invitation-kind events only. kind='public' events show no
            Preview Invitation or invitation controls. */}
        {isInvitationEvent(event as { kind?: string | null }) && (
          <section className="space-y-3" aria-labelledby="invitation-page-heading">
            <h2 id="invitation-page-heading" className="text-xs font-bold uppercase tracking-wider text-zinc-900">
              Invitation page
            </h2>
            <div className="flex flex-wrap gap-2">
              {hasInvitationPage ? (
                <Button asChild size="sm">
                  <Link href={`/invitation/builder-preview/${id}`}>{t("previewInvitation")}</Link>
                </Button>
              ) : (
                <Button asChild size="sm">
                  <Link href={`/dashboard/events/${id}/invitation-page`}>Invitation builder</Link>
                </Button>
              )}
              <Button asChild size="sm" variant="outline">
                <Link href={`/dashboard/events/${id}/guests`}>Guests & RSVPs</Link>
              </Button>
            </div>
          </section>
        )}

        <section className="space-y-3" aria-labelledby="event-page-heading">
          <h2 id="event-page-heading" className="text-xs font-bold uppercase tracking-wider text-zinc-900">
            {event.visibility === "private" ? "Private page" : "Public page"}
          </h2>
          {event.visibility === "private" ? (
            <>
              <p className="mb-3 text-xs font-medium text-zinc-500">{t("privatePageNote")}</p>
              <Button asChild size="sm" variant="outline">
                <Link href={`/events/${event.slug}`} target="_blank">
                  {t("viewPrivatePage")} →
                </Link>
              </Button>
            </>
          ) : (
            <Button asChild size="sm" variant="outline">
              <Link href={`/events/${event.slug}`} target="_blank">
                {t("viewPublicEvent")} →
              </Link>
            </Button>
          )}
        </section>
      </div>
    </OverviewShell>
  );
}

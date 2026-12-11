import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { redirect } from "next/navigation";
import Link from "next/link";
import { IconCalendar as Calendar, IconPlus as Plus } from "@tabler/icons-react";
import { CreateInvitationButton } from "@/components/events/CreateInvitationButton";

export default async function OrgEventsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = createSupabaseAdmin();

  const { data: events } = await supabase
    .from("events")
    .select("id, title, slug, event_date, city, venue, status")
    .eq("organizer_id", id)
    .order("event_date", { ascending: false });

  // Direct to event management: Events → Event Dashboard (no intermediate Manage)
  if (events && events.length > 0) {
    const first = events[0];
    if (first?.id) redirect(`/dashboard/events/${first.id}/overview`);
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Events</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/dashboard/events/new"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" /> New Event
        </Link>
        <CreateInvitationButton label="+ New Invitation" className="px-4 py-2.5 rounded-full" />
        </div>
      </div>

      {(events ?? []).length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-border bg-card/60 flex flex-col items-center justify-center py-14 text-center">
          <Calendar className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-semibold text-foreground">No events yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Create your first event to get started.</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Link href="/dashboard/events/new" className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            Create Event
          </Link>
          <CreateInvitationButton label="Create Invitation" className="px-4 py-2.5 rounded-full" />
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Event</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Date</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Location</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Status</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(events ?? []).map((evt) => (
                <tr key={evt.id} className="hover:bg-muted/40">
                  <td className="px-5 py-4 font-semibold text-foreground">{evt.title}</td>
                  <td className="px-5 py-4 text-muted-foreground">
                    {evt.event_date ? new Date(evt.event_date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "TBA"}
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">{[evt.venue, evt.city].filter(Boolean).join(", ") || "—"}</td>
                  <td className="px-5 py-4">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      evt.status === "approved" || evt.status === "published" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" :
                      evt.status === "draft" ? "bg-muted text-muted-foreground" : "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/60 dark:text-yellow-300"
                    }`}>
                      {evt.status ?? "draft"}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Link href={`/dashboard/events/${evt.id}/overview`} className="text-xs font-semibold text-primary hover:underline">Manage</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { redirect } from "next/navigation";
import Link from "next/link";
import { IconHeart as Heart, IconPlus as Plus } from "@tabler/icons-react";
import { formatMoney as money } from "@/lib/money";

export default async function OrgFundraisersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = createSupabaseAdmin();

  const { data: fundraisers } = await supabase
    .from("fundraisers")
    .select("id, title, slug, goal, raised, status, created_at")
    .eq("organizer_id", id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  // Direct to fundraiser management: Fundraisers → Fundraiser Dashboard (no intermediate Manage click)
  // Deterministic: most recent active fundraiser (created_at desc)
  if (fundraisers && fundraisers.length > 0) {
    const first = fundraisers[0];
    if (first?.id) redirect(`/dashboard/fundraisers/${first.id}/overview`);
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Fundraisers</h1>
        </div>
        <Link
          href="/create-fundraiser"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" /> New Fundraiser
        </Link>
      </div>

      {(fundraisers ?? []).length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-border bg-card/60 flex flex-col items-center justify-center py-14 text-center">
          <Heart className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-semibold text-foreground">No fundraisers yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Launch your first fundraiser campaign.</p>
          <Link href="/create-fundraiser" className="mt-4 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
            Start Fundraiser
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Campaign</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Raised</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Goal</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Progress</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Status</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(fundraisers ?? []).map((f) => {
                const pct = Number(f.goal) > 0 ? Math.min(100, Math.round((Number(f.raised) / Number(f.goal)) * 100)) : 0;
                return (
                  <tr key={f.id} className="hover:bg-muted/40">
                    <td className="px-5 py-4 font-semibold text-foreground">{f.title}</td>
                    <td className="px-5 py-4 font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">{money(f.raised)}</td>
                    <td className="px-5 py-4 text-muted-foreground tabular-nums">{money(f.goal)}</td>
                    <td className="px-5 py-4">
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="mt-0.5 text-xs text-muted-foreground tabular-nums">{pct}%</span>
                    </td>
                    <td className="px-5 py-4">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        f.status === "published" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" :
                        f.status === "draft" ? "bg-muted text-muted-foreground" : "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/60 dark:text-yellow-300"
                      }`}>{f.status ?? "draft"}</span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <Link href={`/dashboard/fundraisers/${f.id}/overview`} className="text-xs font-semibold text-primary hover:underline">Manage</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

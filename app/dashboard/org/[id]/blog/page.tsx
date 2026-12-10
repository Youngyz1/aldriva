import { createSupabaseAdmin } from "@/lib/supabase-admin";
import Link from "next/link";
import { IconBook as BookOpen, IconPlus as Plus } from "@tabler/icons-react";

export default async function OrgBlogPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = createSupabaseAdmin();

  const { data: articles } = await supabase
    .from("articles")
    .select("id, title, slug, status, published_at")
    .eq("organizer_id", id)
    .order("created_at", { ascending: false });

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Blog / Articles</h1>
        </div>
        <Link
          href="/dashboard/articles"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" /> New Article
        </Link>
      </div>

      {(articles ?? []).length === 0 ? (
        <div className="rounded-[22px] border border-dashed border-border bg-card/60 flex flex-col items-center justify-center py-14 text-center">
          <BookOpen className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-semibold text-foreground">No articles yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Share updates, stories, and news with your community.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[22px] border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Title</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Status</th>
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-muted-foreground">Published</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(articles ?? []).map((a) => (
                <tr key={a.id} className="hover:bg-muted/40">
                  <td className="px-5 py-4 font-semibold text-foreground">{a.title}</td>
                  <td className="px-5 py-4">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      a.status === "published" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground"
                    }`}>{a.status}</span>
                  </td>
                  <td className="px-5 py-4 text-muted-foreground">
                    {a.published_at ? new Date(a.published_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Link href={`/articles/${a.slug}`} className="text-xs font-semibold text-primary hover:underline">View</Link>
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

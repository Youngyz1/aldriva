import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { IconStar as Star } from "@tabler/icons-react";

export default async function OrgReviewsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = createSupabaseAdmin();

  const { data: org } = await supabase
    .from("organizers")
    .select("average_rating, review_count")
    .eq("id", id)
    .maybeSingle();

  const { data: reviews } = await supabase
    .from("reviews")
    .select("id, rating, review, created_at")
    .eq("organizer_id", id)
    .order("created_at", { ascending: false });

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization</p>
        <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Reviews</h1>
        {org?.average_rating && (
          <p className="mt-1 text-sm text-muted-foreground">
            ★ {Number(org.average_rating).toFixed(1)} average · {org.review_count ?? 0} reviews
          </p>
        )}
      </div>

      {(reviews ?? []).length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[22px] border border-dashed border-border bg-card/60 py-16 text-center">
          <Star className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="font-semibold text-foreground">No reviews yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Reviews from attendees and donors will appear here.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {(reviews ?? []).map((r) => (
            <div key={r.id} className="rounded-[22px] border border-border bg-card p-5">
              <div className="flex items-center gap-1.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} className={`h-4 w-4 ${i < r.rating ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground/30"}`} />
                ))}
                <span className="ml-2 text-xs text-muted-foreground">
                  {new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                </span>
              </div>
              {r.review && <p className="mt-3 text-sm leading-relaxed text-foreground/90">{r.review}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

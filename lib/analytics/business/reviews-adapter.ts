import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows, type AnalyticsDateWindows } from "./shared";
import type { ReviewsAnalyticsData } from "./types";

interface ReviewRow {
  id: string;
  rating: number | null;
  is_approved: boolean | null;
  created_at: string;
}

export async function loadReviewsAnalytics(
  admin: SupabaseClient,
  params: {
    organizerId: string;
    windows: AnalyticsDateWindows;
  }
): Promise<ReviewsAnalyticsData | undefined> {
  const { organizerId, windows } = params;

  const rows = await fetchAllRows<ReviewRow>((from, to) =>
    admin
      .from("reviews")
      .select("id, rating, is_approved, created_at")
      .eq("organizer_id", organizerId)
      .is("event_id", null)
      .is("fundraiser_id", null)
      .order("created_at", { ascending: false })
      .range(from, to)
  );

  if (rows.length === 0) return undefined;

  let ratingSum = 0;
  let totalApprovedCount = 0;
  let newReviewsCount = 0;
  let previousNewReviewsCount = 0;

  const currentFromMs = windows.currentFrom.getTime();
  const currentToMs = windows.currentTo.getTime();
  const previousFromMs = windows.previousFrom.getTime();

  for (const row of rows) {
    const rating = Number(row.rating ?? 0);
    if (row.is_approved !== false && Number.isFinite(rating) && rating > 0) {
      ratingSum += rating;
      totalApprovedCount += 1;
    }

    const createdMs = Date.parse(row.created_at);
    if (!Number.isFinite(createdMs)) continue;
    if (createdMs >= currentFromMs && createdMs <= currentToMs) {
      newReviewsCount += 1;
    } else if (createdMs >= previousFromMs && createdMs < currentFromMs) {
      previousNewReviewsCount += 1;
    }
  }

  return {
    averageRating:
      totalApprovedCount > 0 ? Math.round((ratingSum / totalApprovedCount) * 10) / 10 : null,
    totalApprovedCount,
    newReviewsCount,
    previousNewReviewsCount,
  };
}

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { COUNTED_DONATION_STATUSES } from "@/lib/fundraiser-dashboard";
import {
  DONATIONS_MAX_PAGE_SIZE,
  DONATIONS_PAGE_SIZE,
  isAnonymousDonorName,
  type DonationSort,
} from "@/lib/fundraiser-donations";
import { normalizeCurrency } from "@/lib/currency.mjs";

const MAX_DONATION_OFFSET = 100_000;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const search = req.nextUrl.searchParams;
  const offset = Number(search.get("offset") ?? 0);
  const requestedLimit = search.has("limit")
    ? Number(search.get("limit"))
    : DONATIONS_PAGE_SIZE;
  const requestedSort = search.get("sort") ?? "newest";

  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > MAX_DONATION_OFFSET ||
    !Number.isSafeInteger(requestedLimit) ||
    requestedLimit < 1 ||
    requestedSort !== "newest" && requestedSort !== "largest"
  ) {
    return NextResponse.json(
      { ok: false, reason: "Invalid donation page request." },
      { status: 400 }
    );
  }

  const limit = Math.min(requestedLimit, DONATIONS_MAX_PAGE_SIZE);
  const sort: DonationSort = requestedSort;
  const supabaseAdmin = createSupabaseAdmin();
  const { data: fundraiser } = await supabaseAdmin
    .from("fundraisers")
    .select("currency")
    .eq("id", id)
    .maybeSingle();
  const fundraiserCurrency = normalizeCurrency(fundraiser?.currency) ?? "USD";

  // `user_id` is selected only for joining non-anonymous public profiles and
  // is stripped from the response. Anonymous rows are excluded from the join.
  let query = supabaseAdmin
    .from("donations")
    .select("id, donor_name, amount, currency, created_at, user_id")
    .eq("fundraiser_id", id)
    .ilike("currency", fundraiserCurrency)
    .in("status", [...COUNTED_DONATION_STATUSES]);

  if (sort === "largest") {
    query = query
      .order("amount", { ascending: false })
      .order("id", { ascending: true });
  } else {
    query = query
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });
  }

  const { data: page, error } = await query.range(offset, offset + limit);

  if (error) {
    return NextResponse.json(
      { ok: false, reason: error.message },
      { status: 500 }
    );
  }

  const hasMore = (page?.length ?? 0) > limit;
  const donations = (page ?? []).slice(0, limit);
  const userIds = Array.from(
    new Set(
      donations
        .filter((donation) => !isAnonymousDonorName(donation.donor_name))
        .map((donation) => donation.user_id)
        .filter((userId): userId is string => Boolean(userId))
    )
  );

  let profileMap: Record<
    string,
    { id: string; display_name: string | null; avatar_url: string | null }
  > = {};
  if (userIds.length > 0) {
    const { data: profiles } = await supabaseAdmin
      .from("public_profiles")
      .select("id, display_name, avatar_url")
      .in("id", userIds);
    profileMap = Object.fromEntries(
      (profiles ?? []).map((profile) => [profile.id, profile])
    );
  }

  // Anonymous identity is masked at the server boundary: do not return even
  // a null profile key that could later be used to attach a name or avatar.
  const rows = donations.map((donation) => {
    const base = {
      id: donation.id,
      donor_name: isAnonymousDonorName(donation.donor_name)
        ? "Anonymous"
        : donation.donor_name,
      amount: donation.amount,
      currency: donation.currency ?? null,
      created_at: donation.created_at,
    };

    if (isAnonymousDonorName(donation.donor_name)) return base;

    return {
      ...base,
      profile: donation.user_id ? profileMap[donation.user_id] ?? null : null,
    };
  });

  return NextResponse.json({ ok: true, donations: rows, hasMore });
}

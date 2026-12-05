import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { HeroCardKind } from "@/lib/homepage-hero-cards";

export async function GET(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { searchParams } = new URL(request.url);
  const kind = searchParams.get("kind") as HeroCardKind | null;
  const query = (searchParams.get("q") ?? "").trim().slice(0, 100);
  if (!kind || !["event", "fundraiser", "business"].includes(kind)) {
    return NextResponse.json({ error: "Choose events, fundraisers, or businesses." }, { status: 400 });
  }
  const admin = createSupabaseAdmin();
  const now = new Date().toISOString();
  if (kind === "event") {
    let q = admin.from("events").select("id, title, slug, event_date, city")
      .eq("visibility", "public").eq("status", "approved").is("deleted_at", null).gte("event_date", now);
    if (query) q = q.ilike("title", `%${query}%`);
    const { data, error } = await q.order("event_date", { ascending: true }).limit(20);
    if (error) return NextResponse.json({ error: "Could not search eligible events." }, { status: 500 });
    return NextResponse.json({ records: (data ?? []).map((row) => ({ ...row, label: row.title, href: `/events/${row.slug}` })) });
  }
  if (kind === "fundraiser") {
    let q = admin.from("fundraisers").select("id, title, slug")
      .eq("status", "published").is("deleted_at", null);
    if (query) q = q.ilike("title", `%${query}%`);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(20);
    if (error) return NextResponse.json({ error: "Could not search eligible fundraisers." }, { status: 500 });
    return NextResponse.json({ records: (data ?? []).map((row) => ({ ...row, label: row.title, href: `/fundraisers/${row.slug}` })) });
  }
  let q = admin.from("businesses").select("id, name, slug")
    .eq("status", "active").eq("is_flagged", false);
  if (query) q = q.ilike("name", `%${query}%`);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(20);
  if (error) return NextResponse.json({ error: "Could not search eligible businesses." }, { status: 500 });
  return NextResponse.json({ records: (data ?? []).map((row) => ({ ...row, label: row.name, href: `/businesses/${row.slug}` })) });
}

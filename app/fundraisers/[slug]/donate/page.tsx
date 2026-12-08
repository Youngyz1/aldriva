import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { notFound } from "next/navigation";
import DonatePage from "./DonatePage";

export default async function FundraiserDonatePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const adminSupabase = createSupabaseAdmin();

  let fundraiser = null;
  try {
    const fundraiserRes = await adminSupabase
      .from("fundraisers")
      .select("id, title, slug, organizer, banner, raised, goal, currency")
      .eq("slug", slug)
      .maybeSingle();
    fundraiser = fundraiserRes.data;
  } catch (err) {
    console.error("[FundraiserDonatePage] Error loading page data:", err);
  }

  if (!fundraiser) return notFound();

  const goal = fundraiser.goal ?? 0;

  return (
    <DonatePage
      fundraiserTitle={fundraiser.title}
      currency={fundraiser.currency || "USD"}
      fundraiserSlug={fundraiser.slug}
      organizerName={fundraiser.organizer || "Campaign organizer"}
      banner={
        fundraiser.banner ||
        "https://images.unsplash.com/photo-1529390079861-591de354faf5?q=80&w=800&auto=format&fit=crop"
      }
      raised={fundraiser.raised ?? 0}
      goal={goal}
    />
  );
}

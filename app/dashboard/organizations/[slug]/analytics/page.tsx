import { notFound, redirect } from "next/navigation";
import { createSupabaseAdmin } from "@/lib/supabase-admin";

export default async function OrgAnalyticsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = createSupabaseAdmin();
  const { data: org } = await supabase
    .from("organizers")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (!org) return notFound();
  redirect(`/dashboard/org/${org.id}/analytics`);
}

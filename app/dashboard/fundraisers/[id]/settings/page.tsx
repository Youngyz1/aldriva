import Link from "next/link";
import { notFound } from "next/navigation";
import { assertCanManageFundraiser } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getFundraiserDonationStats } from "@/lib/fundraiser-dashboard";
import { resolveBeneficiary } from "@/lib/beneficiary";
import { FundraiserSectionTabs } from "@/components/fundraisers/FundraiserSectionTabs";
import FundraiserDeleteCard from "@/components/fundraisers/FundraiserDeleteCard.client";

export default async function SettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const auth = await assertCanManageFundraiser(id);
  if (!auth.ok) return notFound();

  const admin = createSupabaseAdmin();
  const [{ data: f }, stats] = await Promise.all([
    admin
      .from("fundraisers")
      .select("id, title, status, organizer_id, organizer, beneficiary")
      .eq("id", id)
      .maybeSingle(),
    getFundraiserDonationStats(admin, id),
  ]);

  if (!f) return notFound();

  let orgName: string | null = (f.organizer as string | null) ?? null;
  if (f.organizer_id) {
    const { data: org } = await admin
      .from("organizers")
      .select("name")
      .eq("id", f.organizer_id)
      .maybeSingle();
    if (org?.name) orgName = org.name;
  }

  const beneficiary = resolveBeneficiary(f.beneficiary ?? null, orgName);
  const hasDonations = stats.donationCount > 0 || (stats.totalsPerCurrency[0]?.total ?? 0) > 0;

  return (
    <div className="w-full space-y-5 pb-8">
      <FundraiserSectionTabs fundraiserId={id} group="settings" />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">{f.title ?? "Fundraiser"}</p>
        </div>
        <Link
          href={`/fundraisers/edit/${id}`}
          className="inline-flex items-center rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95 sm:text-sm"
        >
          Edit fundraiser details
        </Link>
      </div>

      <section className="rounded-[22px] border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Beneficiaries</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {beneficiary
                ? `${beneficiary.name} (${beneficiary.type !== "self" ? beneficiary.type : "Self"})`
                : "No beneficiary set yet."}
            </p>
          </div>
          <Link
            href={`/dashboard/fundraisers/${id}/beneficiaries`}
            className="inline-flex items-center rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            Manage beneficiaries
          </Link>
        </div>
      </section>

      <FundraiserDeleteCard
        fundraiserId={id}
        title={f.title ?? "Fundraiser"}
        hasDonations={hasDonations}
      />
    </div>
  );
}

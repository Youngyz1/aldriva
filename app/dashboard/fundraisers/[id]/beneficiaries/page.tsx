import { notFound } from "next/navigation";
import { assertCanManageFundraiser } from "@/lib/entity-authz";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { FundraiserSectionTabs } from "@/components/fundraisers/FundraiserSectionTabs";

export default async function BeneficiariesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const auth = await assertCanManageFundraiser(id);
  if (!auth.ok) return notFound();
  const admin = createSupabaseAdmin();
  const { data: f } = await admin
    .from("fundraisers")
    .select("beneficiary, beneficiary_id")
    .eq("id", id)
    .maybeSingle();
  const ben = f?.beneficiary as { name?: string; type?: string } | null;
  return (
    <div className="w-full space-y-5 pb-8">
      <FundraiserSectionTabs fundraiserId={id} group="settings" />
      <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">Beneficiaries</h1>
      <section
        className="space-y-2 rounded-[22px] border border-border bg-card p-5 sm:p-6"
        aria-labelledby="beneficiary-heading"
      >
        <h2 id="beneficiary-heading" className="text-base font-semibold text-foreground">
          Beneficiary for this fundraiser
        </h2>
        {ben?.name ? (
          <p className="text-sm text-foreground">
            <span className="font-bold">{ben.name}</span> — {ben.type}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            No beneficiary set. Invitation flow (add → invite → accept) is preserved in fundraiser creation.
          </p>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Beneficiary is NOT owner — separate relationship via fundraisers.beneficiary JSONB and beneficiary_accounts. RLS and ledger preserved.
        </p>
      </section>
    </div>
  );
}

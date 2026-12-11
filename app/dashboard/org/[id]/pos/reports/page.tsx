import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { getActiveBusinessCookieName } from "@/lib/active-business";
import { getPosSalesReportOptions } from "@/lib/actions/pos-sales-report-options";
import { isUuid } from "@/lib/pos/input";
import { businessDateString } from "@/lib/pos/sales-report";
import { PosSalesReport } from "@/components/pos/PosSalesReport";
import { PosReportsMigrationNotice } from "@/components/pos/PosReportsMigrationNotice";

/**
 * Organizer mirror of the business POS report. The active business comes from
 * ?business= (the org POS menu adds it) or the active-business cookie; without
 * one we send the user to the org POS picker, which can resolve it. No admin
 * client is used: report options and totals come from the session client.
 */
export default async function OrgPosReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ business?: string | string[] }>;
}) {
  const { id: organizerId } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const query = await searchParams;
  const fromQuery = typeof query.business === "string" ? query.business : null;
  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(getActiveBusinessCookieName(organizerId))?.value ?? null;
  const businessId = fromQuery ?? fromCookie;

  if (!businessId || !isUuid(businessId)) {
    redirect(`/dashboard/org/${organizerId}/pos`);
  }

  const options = await getPosSalesReportOptions(businessId);
  if (!options.success) {
    if (options.messageKey === "pos_reports_migration_missing") {
      return <PosReportsMigrationNotice />;
    }
    return notFound();
  }

  const { data } = options;

  return (
    <PosSalesReport
      businessId={businessId}
      timezone={data.timezone}
      currency={data.currency}
      today={businessDateString(new Date(), data.timezone)}
      branches={data.branches}
      registers={data.registers}
      cashiers={data.cashiers}
    />
  );
}

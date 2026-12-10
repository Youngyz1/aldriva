import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getPosSalesReportOptions } from "@/lib/actions/pos-sales-report-options";
import { businessDateString } from "@/lib/pos/sales-report";
import { PosSalesReport } from "@/components/pos/PosSalesReport";

export default async function BusinessPosReportsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  // The context function decides the report permission and the branches this
  // caller may report on. A caller without report rights gets a 404 here.
  const options = await getPosSalesReportOptions(id);
  if (!options.success) return notFound();

  const { data } = options;

  return (
    <PosSalesReport
      businessId={id}
      timezone={data.timezone}
      currency={data.currency}
      today={businessDateString(new Date(), data.timezone)}
      branches={data.branches}
      registers={data.registers}
      cashiers={data.cashiers}
    />
  );
}

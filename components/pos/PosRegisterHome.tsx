import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listPosRegisters } from "@/lib/actions/pos-registers";
import { listMyOpenPosShifts } from "@/lib/actions/pos-shifts";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { ShiftOpenSince } from "@/components/pos/ShiftOpenSince";

type Props = {
  businessId: string;
  registerId: string;
  backHref: string;
};

export async function PosRegisterHome({ businessId, registerId, backHref }: Props) {
  const t = await getTranslations("Pos");

  const [registersRes, shiftsRes] = await Promise.all([
    listPosRegisters(businessId),
    listMyOpenPosShifts({ businessId }),
  ]);

  const registers = registersRes.success ? registersRes.data : [];
  const register = registers.find((r) => r.id === registerId);
  if (!register) notFound();

  const openShift = shiftsRes.success ? shiftsRes.data.find((s) => s.registerId === registerId) ?? null : null;
  if (!openShift) redirect(backHref);

  const openingCash = formatMinorForDisplay(openShift.openingFloatMinor, openShift.currency)
    ?? `${openShift.openingFloatMinor} ${openShift.currency}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href={backHref} className="text-sm text-zinc-600 hover:text-zinc-900">
          {t("backToRegisters")}
        </Link>
        <h1 className="mt-2 text-xl font-black">{register.name}</h1>
        <p className="mt-1 text-sm text-zinc-600">{register.code}</p>
      </div>

      <div className="space-y-1 text-sm text-zinc-700">
        <ShiftOpenSince iso={openShift.openedAt} />
        <p>{t("shiftOpeningCash", { amount: openingCash })}</p>
      </div>

      <p className="text-sm text-zinc-600">{t("registerHomeNote")}</p>
    </div>
  );
}

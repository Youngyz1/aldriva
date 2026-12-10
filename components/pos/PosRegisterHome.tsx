import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listPosRegisters } from "@/lib/actions/pos-registers";
import { listMyOpenPosShifts } from "@/lib/actions/pos-shifts";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { loadPosSellData } from "@/lib/pos/sell-data";
import { getPosPermissions } from "@/lib/staff/pos-access-server";
import { ShiftOpenSince } from "@/components/pos/ShiftOpenSince";
import { PosSellScreen } from "@/components/pos/PosSellScreen";

type Props = {
  businessId: string;
  registerId: string;
  backHref: string;
};

export async function PosRegisterHome({ businessId, registerId, backHref }: Props) {
  const t = await getTranslations("Pos");
  const te = await getTranslations("PosErrors");

  const [registersRes, shiftsRes] = await Promise.all([
    listPosRegisters(businessId),
    listMyOpenPosShifts({ businessId }),
  ]);

  const registers = registersRes.success ? registersRes.data : [];
  const register = registers.find((r) => r.id === registerId);
  if (!register) notFound();

  const openShift = shiftsRes.success ? shiftsRes.data.find((s) => s.registerId === registerId) ?? null : null;

  return (
    <div className="space-y-6">
      <div>
        <Link href={backHref} className="text-sm text-zinc-600 hover:text-zinc-900">
          {t("backToRegisters")}
        </Link>
        <h1 className="mt-2 text-xl font-black">{register.name}</h1>
        <p className="mt-1 text-sm text-zinc-600">{register.code}</p>
      </div>

      {!openShift ? (
        <div className="space-y-3">
          <p className="text-sm text-zinc-700">{t("noOpenShiftForRegister")}</p>
          <Link href={backHref} className="text-sm font-medium text-zinc-900 underline">
            {t("backToRegisters")}
          </Link>
        </div>
      ) : (
        await (async () => {
          const openingCash = formatMinorForDisplay(openShift.openingFloatMinor, openShift.currency)
            ?? `${openShift.openingFloatMinor} ${openShift.currency}`;
          const [sellData, permissions] = await Promise.all([
            loadPosSellData(businessId, registerId),
            getPosPermissions(businessId, openShift.branchId),
          ]);

          if (!sellData.ok) {
            return (
              <div className="space-y-4">
                <div className="space-y-1 text-sm text-zinc-700">
                  <ShiftOpenSince iso={openShift.openedAt} />
                  <p>{t("shiftOpeningCash", { amount: openingCash })}</p>
                </div>
                <p className="text-sm text-red-600" role="alert">{te(sellData.messageKey as any)}</p>
              </div>
            );
          }

          if (sellData.settings.currency !== openShift.currency) {
            return (
              <div className="space-y-4">
                <div className="space-y-1 text-sm text-zinc-700">
                  <ShiftOpenSince iso={openShift.openedAt} />
                  <p>{t("shiftOpeningCash", { amount: openingCash })}</p>
                </div>
                <p className="text-sm text-red-600" role="alert">{te("pos_currency_mismatch")}</p>
              </div>
            );
          }

          return (
            <div className="space-y-6">
              <div className="space-y-1 text-sm text-zinc-700">
                <ShiftOpenSince iso={openShift.openedAt} />
                <p>{t("shiftOpeningCash", { amount: openingCash })}</p>
              </div>
              <PosSellScreen
                businessId={businessId}
                registerId={registerId}
                shiftId={openShift.id}
                backHref={backHref}
                settings={sellData.settings}
                initialCatalog={sellData.catalog}
                canDiscount={permissions.canDiscountOverride}
                canPriceOverride={permissions.canPriceOverride}
                canCustom={permissions.canCustomItem && sellData.allowUntrackedItems}
                canClose={permissions.canShiftClose}
                canManage={permissions.canManage}
                canCashMovement={permissions.canCashMovement || permissions.canManage}
              />
            </div>
          );
        })()
      )}
    </div>
  );
}

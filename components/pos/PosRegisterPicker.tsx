"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { OpenShiftForm } from "@/components/pos/OpenShiftForm";
import { CreateRegisterForm } from "@/components/pos/CreateRegisterForm";
import { ShiftOpenSince } from "@/components/pos/ShiftOpenSince";
import { PosCashMovementDialog } from "@/components/pos/PosCashMovementDialog";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import type { PosPermissions, PosRegister, PosRegisterFormOptions, PosShift } from "@/lib/pos/types";
import type { OpenPosShiftManagerRow } from "@/lib/actions/pos-shifts";

type Props = {
  businessId: string;
  currency: string | null;
  settingsReady: boolean;
  registers: PosRegister[];
  openShifts: PosShift[];
  busyRegisterIds: string[];
  permissions: PosPermissions;
  formOptions: PosRegisterFormOptions | null;
  loadErrorKey: string | null;
  settingsHref: string;
  importHref: string;
  reportsHref: string;
  registerBasePath: string;
  registerQuery: string;
  managerOpenShifts?: OpenPosShiftManagerRow[];
};

export function PosRegisterPicker({
  businessId,
  currency,
  settingsReady,
  registers,
  openShifts,
  busyRegisterIds,
  permissions,
  formOptions,
  loadErrorKey,
  settingsHref,
  importHref,
  reportsHref,
  registerBasePath,
  registerQuery,
  managerOpenShifts = [],
}: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const locale = useLocale();
  const fr = locale === "fr";
  const [openFormRegisterId, setOpenFormRegisterId] = useState<string | null>(null);
  const [movementTarget, setMovementTarget] = useState<{ shiftId: string; currency: string; type: "pay_in" | "pay_out" } | null>(null);

  const openShiftByRegisterId = useMemo(() => {
    const map = new Map<string, PosShift>();
    for (const shift of openShifts) {
      if (!map.has(shift.registerId)) map.set(shift.registerId, shift);
    }
    return map;
  }, [openShifts]);

  const busyRegisterIdSet = useMemo(() => new Set(busyRegisterIds), [busyRegisterIds]);

  const activeRegisters = registers.filter((r) => r.status === "active");
  const archivedRegisters = registers.filter((r) => r.status === "archived");

  function errText(key: string | null): string | null {
    if (!key) return null;
    return te(toPosErrorMessageKey(key) as any);
  }

  function registerHref(registerId: string): string {
    return `${registerBasePath}/${registerId}${registerQuery}`;
  }

  function openingCashText(shift: PosShift): string {
    const formatted = formatMinorForDisplay(shift.openingFloatMinor, shift.currency);
    return formatted ?? `${shift.openingFloatMinor} ${shift.currency}`;
  }

  const loadError = errText(loadErrorKey);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-black">{t("title")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("intro")}</p>
      </div>

      {loadError ? (
        <p className="text-sm text-red-600" role="alert">{t("pickerLoadError")}</p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Link
          href={`${registerBasePath.replace(/\/register$/, "/shifts")}${registerQuery}`}
          className="inline-flex items-center rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
        >
          {t("shiftsClosedLink")}
        </Link>
        {permissions.canReports ? (
          <Link
            href={reportsHref}
            className="inline-flex items-center rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
          >
            {t("reportsLink")}
          </Link>
        ) : null}
        {permissions.canManage ? (
          <>
            <Link
              href={settingsHref}
              className="inline-flex items-center rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
            >
              {t("settingsLink")}
            </Link>
            <Link
              href={importHref}
              className="inline-flex items-center rounded-xl bg-orange-700 px-4 py-2 text-sm font-medium text-white hover:bg-orange-800"
            >
              {t("importLink")}
            </Link>
          </>
        ) : null}
      </div>

      {!settingsReady ? (
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4" role="status">
          <p className="text-sm text-amber-900">{t("pickerSettingsRequired")}</p>
          {permissions.canManage ? (
            <Link href={settingsHref} className="text-sm font-medium text-orange-700 hover:text-orange-800">
              {t("settingsLink")}
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-4">
        <h2 className="text-base font-semibold text-zinc-900">{t("pickerRegistersTitle")}</h2>

        {activeRegisters.length === 0 ? (
          <p className="text-sm text-zinc-600">
            {permissions.canManage ? t("pickerNoRegisters") : t("pickerNoRegistersCashier")}
          </p>
        ) : (
          <div className="space-y-3">
            {activeRegisters.map((register) => {
              const openShift = openShiftByRegisterId.get(register.id) ?? null;
              const busyByOther = !openShift && busyRegisterIdSet.has(register.id);
              const showOpenForm = openFormRegisterId === register.id && !openShift && !busyByOther;
              return (
                <div key={register.id} className="rounded-xl border border-zinc-200 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900">{register.name}</p>
                      <p className="text-sm text-zinc-600">{register.code}</p>
                      {busyByOther ? (
                        <span className="mt-2 inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                          {t("registerInUse")}
                        </span>
                      ) : null}
                    </div>
                    {openShift ? (
                      <Link
                        href={registerHref(register.id)}
                        className="inline-flex h-12 items-center justify-center rounded-xl bg-orange-700 px-4 text-sm font-medium text-white hover:bg-orange-800"
                      >
                        {t("resumeShift")}
                      </Link>
                    ) : !busyByOther && permissions.canShiftOpen && settingsReady && currency ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12"
                        onClick={() => setOpenFormRegisterId(showOpenForm ? null : register.id)}
                      >
                        {t("openShift")}
                      </Button>
                    ) : null}
                  </div>

                  {openShift ? (
                    <div className="mt-3 space-y-1 text-sm text-zinc-700">
                      <ShiftOpenSince iso={openShift.openedAt} />
                      <p>{t("shiftOpeningCash", { amount: openingCashText(openShift) })}</p>
                    </div>
                  ) : null}

                  {!openShift && !busyByOther && !permissions.canShiftOpen ? (
                    <p className="mt-3 text-sm text-zinc-500">{t("pickerCannotOpen")}</p>
                  ) : null}

                  {showOpenForm && currency ? (
                    <div className="mt-4 border-t border-zinc-200 pt-4">
                      <OpenShiftForm
                        businessId={businessId}
                        registerId={register.id}
                        currency={currency}
                        registerHref={registerHref(register.id)}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {permissions.canManage && archivedRegisters.length > 0 ? (
          <div className="space-y-3">
            {archivedRegisters.map((register) => (
              <div key={register.id} className="rounded-xl border border-zinc-200 p-4 opacity-60">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-zinc-900">{register.name}</p>
                    <p className="text-sm text-zinc-600">{register.code}</p>
                  </div>
                  <span className="text-xs font-medium text-zinc-500">{t("registerArchived")}</span>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {managerOpenShifts.length > 0 ? (
        <div className="space-y-3 border-t border-zinc-200 pt-6">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">{fr ? "Postes ouverts (direction)" : "Open shifts (manager)"}</h2>
            <p className="mt-1 text-sm text-zinc-500">
              {fr ? "Enregistrez une entrée ou une sortie de caisse. Le comptant attendu n'est pas affiché." : "Record a pay in or pay out. Expected cash is not shown."}
            </p>
          </div>
          <ul className="space-y-3">
            {managerOpenShifts.map((shift) => (
              <li key={shift.id} className="rounded-xl border border-zinc-200 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold text-zinc-900">{shift.registerName}</p>
                    <p className="text-sm text-zinc-600">{shift.registerCode}</p>
                    <p className="text-xs text-zinc-500">
                      {fr ? "Ouvert le" : "Opened"}: {new Date(shift.openedAt).toLocaleString(fr ? "fr-CA" : "en-GB")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 min-h-11"
                      onClick={() => setMovementTarget({ shiftId: shift.id, currency: shift.currency, type: "pay_in" })}
                    >
                      {fr ? "Entrée de caisse" : "Pay in"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11 min-h-11"
                      onClick={() => setMovementTarget({ shiftId: shift.id, currency: shift.currency, type: "pay_out" })}
                    >
                      {fr ? "Sortie de caisse" : "Pay out"}
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {movementTarget ? (
        <PosCashMovementDialog
          businessId={businessId}
          shiftId={movementTarget.shiftId}
          currency={movementTarget.currency}
          type={movementTarget.type}
          open={true}
          onClose={() => setMovementTarget(null)}
          onRecorded={() => { /* keep dialog success state; list refreshes on next load */ }}
        />
      ) : null}

      {permissions.canManage && formOptions ? (
        <div className="border-t border-zinc-200 pt-6">
          <CreateRegisterForm businessId={businessId} options={formOptions} />
        </div>
      ) : null}
    </div>
  );
}

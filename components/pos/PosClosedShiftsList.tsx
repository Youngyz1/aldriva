"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { listClosedPosShifts, type ClosedShiftListRow } from "@/lib/actions/pos-shift-reports";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import type { PosRegister } from "@/lib/pos/types";

type Props = {
  businessId: string;
  registers: PosRegister[];
  initialRows: ClosedShiftListRow[];
  initialNextCursor: string | null;
  initialErrorKey: string | null;
  detailBasePath: string;
  detailQuery: string;
};

function hasCash(row: ClosedShiftListRow): row is ClosedShiftListRow & { expected: string | null; counted: string | null; difference: string | null; reason: string | null; openingFloat: string } {
  return Object.hasOwn(row, "expected");
}

export function PosClosedShiftsList({
  businessId,
  registers,
  initialRows,
  initialNextCursor,
  initialErrorKey,
  detailBasePath,
  detailQuery,
}: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");

  const [rows, setRows] = useState<ClosedShiftListRow[]>(initialRows);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [errorKey, setErrorKey] = useState<string | null>(initialErrorKey);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"" | "closed" | "force_closed">("");
  const [registerFilter, setRegisterFilter] = useState<string>("");

  async function load(reset: boolean) {
    setLoading(true);
    setErrorKey(null);
    try {
      const res = await listClosedPosShifts({
        businessId,
        status: statusFilter === "" ? undefined : statusFilter,
        registerId: registerFilter === "" ? undefined : registerFilter,
        cursor: reset ? undefined : (nextCursor ?? undefined),
        limit: 25,
      });
      if (!res.success) {
        setErrorKey(toPosErrorMessageKey(res.messageKey));
        if (reset) setRows([]);
        return;
      }
      setRows((prev) => (reset ? res.data.rows : [...prev, ...res.data.rows]));
      setNextCursor(res.data.nextCursor);
    } catch {
      setErrorKey(toPosErrorMessageKey("generic_error"));
      if (reset) setRows([]);
    } finally {
      setLoading(false);
    }
  }

  function detailHref(shiftId: string): string {
    return `${detailBasePath}/${shiftId}${detailQuery}`;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-black">{t("shiftsClosedTitle")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("shiftsClosedIntro")}</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="block text-sm">
          <span className="mb-1 block text-zinc-700">{t("shiftsFilterStatus")}</span>
          <select
            className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 sm:w-48"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "" | "closed" | "force_closed")}
          >
            <option value="">{t("shiftsFilterAll")}</option>
            <option value="closed">{t("shiftsStatusClosed")}</option>
            <option value="force_closed">{t("shiftsStatusForceClosed")}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-zinc-700">{t("shiftsFilterRegister")}</span>
          <select
            className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900 sm:w-56"
            value={registerFilter}
            onChange={(e) => setRegisterFilter(e.target.value)}
          >
            <option value="">{t("shiftsFilterAllRegisters")}</option>
            {registers.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({r.code})</option>
            ))}
          </select>
        </label>
        <Button type="button" variant="outline" className="h-10" onClick={() => void load(true)} disabled={loading}>
          {loading ? t("recentSalesLoading") : t("recentSalesRefresh")}
        </Button>
      </div>

      {errorKey ? <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p> : null}

      {!loading && !errorKey && rows.length === 0 ? (
        <p className="text-sm text-zinc-500">{t("shiftsEmpty")}</p>
      ) : null}

      {rows.length > 0 ? (
        <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
          {rows.map((row) => {
            const cash = hasCash(row);
            const diffText = cash ? row.difference : null;
            const isNegative = typeof diffText === "string" && diffText.startsWith("-");
            return (
              <li key={row.id} className="py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="font-medium text-zinc-900">{row.registerName} <span className="text-zinc-500">({row.registerCode})</span></p>
                    <p className="text-zinc-600">{row.cashierName ?? t("shiftsCashierLabel")}</p>
                    <p className="text-zinc-700">
                      <span className="text-zinc-500">{t("shiftsOpenedAt")}:</span> {row.openedAt}
                    </p>
                    <p className="text-zinc-700">
                      <span className="text-zinc-500">{t("shiftsClosedAt")}:</span> {row.closedAt}
                    </p>
                    <p className="text-zinc-700">
                      <span className="inline-flex items-center rounded-full border border-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-700">
                        {row.status === "force_closed" ? t("shiftsStatusForceClosed") : t("shiftsStatusClosed")}
                      </span>
                    </p>
                    {cash ? (
                      <div className="space-y-1 pt-1">
                        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsOpeningFloat")}:</span> {row.openingFloat}</p>
                        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsExpectedCash")}:</span> {row.expected ?? "-"}</p>
                        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsCountedCash")}:</span> {row.counted ?? "-"}</p>
                        <p className="text-zinc-900">
                          <span className="text-zinc-500">{t("shiftsDifference")}:</span>{" "}
                          <span className={isNegative ? "font-semibold" : ""}>
                            {row.difference ?? "-"}{isNegative ? " (-)" : ""}
                          </span>
                        </p>
                        <p className="text-zinc-700"><span className="text-zinc-500">{t("shiftsReason")}:</span> {row.reason ?? t("shiftsNoReason")}</p>
                      </div>
                    ) : null}
                  </div>
                  <Link
                    href={detailHref(row.id)}
                    className="inline-flex h-10 items-center justify-center rounded-xl border border-zinc-200 px-4 text-sm font-medium text-zinc-800 hover:bg-zinc-50 sm:shrink-0"
                  >
                    {t("shiftsDetailTitle")}
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {nextCursor ? (
        <div>
          <Button type="button" variant="outline" className="h-10" onClick={() => void load(false)} disabled={loading}>
            {t("shiftsLoadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

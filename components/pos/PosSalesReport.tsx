"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getPosSalesReport } from "@/lib/actions/pos-sales-report";
import type {
  ReportBranchOption,
  ReportCashierOption,
  ReportRegisterOption,
} from "@/lib/pos/sales-report";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { formatMinorForDisplay } from "@/lib/pos/open-shift-input";
import {
  buildSalesReportCsv,
  isFilterDirty,
  type PosSalesReportPayload,
  type ReportCurrencyBlock,
  type SalesReportFilterDraft,
} from "@/lib/pos/sales-report";

type Props = {
  businessId: string;
  timezone: string;
  currency: string | null;
  today: string;
  branches: ReportBranchOption[];
  registers: ReportRegisterOption[];
  cashiers: ReportCashierOption[];
};

function money(minor: string, currency: string): string {
  return formatMinorForDisplay(minor, currency) ?? `${minor} ${currency}`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-t border-zinc-200 pt-2">
      <dt className="text-xs font-medium text-zinc-600">{label}</dt>
      <dd className="mt-1 text-base font-semibold tabular-nums text-zinc-900">{value}</dd>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold text-zinc-900">{children}</h3>;
}

export function PosSalesReport({
  businessId,
  timezone,
  currency,
  today,
  branches,
  registers,
  cashiers,
}: Props) {
  const t = useTranslations("PosReports");
  const te = useTranslations("PosErrors");

  const emptyDraft: SalesReportFilterDraft = {
    startDate: today,
    endDate: today,
    branchId: "",
    registerId: "",
    cashierUserId: "",
  };

  const [draft, setDraft] = useState<SalesReportFilterDraft>(emptyDraft);
  const [applied, setApplied] = useState<SalesReportFilterDraft | null>(null);
  const [report, setReport] = useState<PosSalesReportPayload | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const visibleRegisters = useMemo(
    () => (draft.branchId ? registers.filter((r) => r.branchId === draft.branchId) : registers),
    [draft.branchId, registers],
  );

  const dirty = applied !== null && isFilterDirty(applied, draft);

  function update(patch: Partial<SalesReportFilterDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  function onBranchChange(branchId: string) {
    const registerStillValid =
      draft.registerId === "" ||
      registers.some((r) => r.id === draft.registerId && (branchId === "" || r.branchId === branchId));
    setDraft((prev) => ({
      ...prev,
      branchId,
      registerId: registerStillValid ? prev.registerId : "",
    }));
  }

  async function apply() {
    setLoading(true);
    setErrorKey(null);
    const snapshot = { ...draft };
    try {
      const result = await getPosSalesReport({
        businessId,
        startDate: snapshot.startDate || undefined,
        endDate: snapshot.endDate || undefined,
        timezone,
        branchId: snapshot.branchId || undefined,
        registerId: snapshot.registerId || undefined,
        cashierUserId: snapshot.cashierUserId || undefined,
      });
      if (!result.success) {
        setErrorKey(toPosErrorMessageKey(result.messageKey));
        setReport(null);
        setApplied(null);
        return;
      }
      setReport(result.data);
      setApplied(snapshot);
    } catch {
      setErrorKey(toPosErrorMessageKey("generic_error"));
      setReport(null);
      setApplied(null);
    } finally {
      setLoading(false);
    }
  }

  function reset() {
    setDraft({ ...emptyDraft });
    setApplied(null);
    setReport(null);
    setErrorKey(null);
  }

  function downloadCsv() {
    if (!report) return;
    const csv = buildSalesReportCsv(report, {
      fileTitle: t("csvFileTitle"),
      period: t("period"),
      timezone: t("timezone"),
      currency: t("currency"),
      gross: t("grossSales"),
      discounts: t("discounts"),
      tax: t("tax"),
      total: t("totalSales"),
      tips: t("tips"),
      refunds: t("refunds"),
      net: t("netTotal"),
      salesCount: t("salesCount"),
      voidedCount: t("voidedCount"),
      voidedTotal: t("voidedTotal"),
      paymentMethods: t("paymentMethods"),
      method: t("method"),
      count: t("count"),
      amount: t("amount"),
      kind: t("kind"),
      payment: t("payment"),
      refund: t("refund"),
      cashMovements: t("payInOut"),
      type: t("type"),
      reason: t("reason"),
      payIn: t("payIn"),
      payOut: t("payOut"),
      bestSellers: t("bestSellers"),
      item: t("item"),
      quantity: t("quantity"),
      netAmount: t("netAmount"),
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pos-sales-report-${report.startDate}-${report.endDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const taxNote = report
    ? report.pricesIncludeTax
      ? t("pricesIncludeTax")
      : t("pricesExcludeTax")
    : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-black">{t("title")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("intro")}</p>
      </div>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!loading) void apply();
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-700">{t("startDate")}</span>
            <Input
              type="date"
              value={draft.startDate}
              max={draft.endDate || undefined}
              onChange={(event) => update({ startDate: event.target.value })}
              disabled={loading}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-700">{t("endDate")}</span>
            <Input
              type="date"
              value={draft.endDate}
              min={draft.startDate || undefined}
              onChange={(event) => update({ endDate: event.target.value })}
              disabled={loading}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-700">{t("branch")}</span>
            <select
              className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900"
              value={draft.branchId}
              onChange={(event) => onBranchChange(event.target.value)}
              disabled={loading}
            >
              <option value="">{t("allBranches")}</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.label}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-700">{t("register")}</span>
            <select
              className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900"
              value={draft.registerId}
              onChange={(event) => update({ registerId: event.target.value })}
              disabled={loading}
            >
              <option value="">{t("allRegisters")}</option>
              {visibleRegisters.map((register) => (
                <option key={register.id} value={register.id}>{register.name} ({register.code})</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-zinc-700">{t("cashier")}</span>
            <select
              className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-900"
              value={draft.cashierUserId}
              onChange={(event) => update({ cashierUserId: event.target.value })}
              disabled={loading}
            >
              <option value="">{t("allCashiers")}</option>
              {cashiers.map((cashier) => (
                <option key={cashier.id} value={cashier.id}>{cashier.name}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button type="submit" className="h-11 sm:w-auto" disabled={loading}>
            {loading ? t("loading") : t("apply")}
          </Button>
          <Button type="button" variant="outline" className="h-11 sm:w-auto" onClick={reset} disabled={loading}>
            {t("reset")}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:ml-auto sm:w-auto"
            onClick={downloadCsv}
            disabled={!report || loading}
          >
            {t("downloadCsv")}
          </Button>
        </div>
      </form>

      {report === null && !loading && !errorKey ? (
        <p className="border-l-2 border-zinc-300 pl-3 text-sm text-zinc-600" role="status">
          {t("notApplied")}
        </p>
      ) : null}

      {dirty && !loading ? (
        <p className="border-l-2 border-amber-400 pl-3 text-sm text-amber-800" role="status">
          {t("filtersChanged")}
        </p>
      ) : null}

      {errorKey ? (
        <p className="text-sm text-red-600" role="alert">{te(errorKey as never)}</p>
      ) : null}

      {report ? (
        <section className="space-y-5" aria-live="polite">
          <div className="border-t border-zinc-200 pt-4">
            <p className="text-sm text-zinc-900">
              <span className="font-medium">{t("period")}:</span>{" "}
              {report.startDate} – {report.endDate}
            </p>
            <p className="mt-1 text-sm text-zinc-600">
              <span className="font-medium">{t("timezone")}:</span> {report.timezone}
              {currency ? ` · ${t("configuredCurrency", { currency })}` : ""}
            </p>
            {taxNote ? <p className="mt-1 text-sm text-zinc-600">{taxNote}</p> : null}
          </div>

          {report.currencyCount > 1 ? (
            <div className="border-l-2 border-amber-400 pl-3" role="status">
              <p className="text-sm font-semibold text-amber-900">{t("mixedCurrencyTitle")}</p>
              <p className="mt-1 text-sm text-amber-800">{t("mixedCurrencyBody")}</p>
            </div>
          ) : null}

          {report.currencies.length === 0 ? (
            <p className="text-sm text-zinc-600">{t("noSales")}</p>
          ) : (
            report.currencies.map((block) => (
              <CurrencyReport key={block.currency} block={block} mixed={report.currencyCount > 1} />
            ))
          )}
        </section>
      ) : null}
    </div>
  );
}

function CurrencyReport({ block, mixed }: { block: ReportCurrencyBlock; mixed: boolean }) {
  const t = useTranslations("PosReports");
  const currency = block.currency;
  const amount = (minor: string) => money(minor, currency);
  const methodLabel = (method: string): string => {
    switch (method) {
      case "cash": return t("methodCash");
      case "card_external": return t("methodCardExternal");
      case "card_stripe": return t("methodCardStripe");
      case "bank_transfer": return t("methodBankTransfer");
      case "mobile_money": return t("methodMobileMoney");
      case "crypto": return t("methodCrypto");
      case "other": return t("methodOther");
      default: return method;
    }
  };

  return (
    <article className="space-y-5 border-t border-zinc-200 pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-zinc-900">
          {mixed ? t("currencyBlock", { currency }) : t("reportTitle")}
        </h2>
        <span className="text-xs font-medium text-zinc-500">{t("salesInPeriod", { count: block.salesCount })}</span>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
        <Metric label={t("grossSales")} value={amount(block.grossSalesMinor)} />
        <Metric label={t("discounts")} value={amount(block.discountsMinor)} />
        <Metric label={t("tax")} value={amount(block.taxMinor)} />
        <Metric label={t("tips")} value={amount(block.tipsMinor)} />
        <Metric label={t("totalSales")} value={amount(block.totalSalesMinor)} />
        <Metric label={t("refunds")} value={amount(block.refundsMinor)} />
        <Metric label={t("netTotal")} value={amount(block.netTotalMinor)} />
        <Metric label={t("voidedCount")} value={String(block.voidedSalesCount)} />
        <Metric label={t("voidedTotal")} value={amount(block.voidedSalesTotalMinor)} />
      </dl>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <section className="space-y-2">
          <SectionTitle>{t("paymentMethods")}</SectionTitle>
          {block.paymentMethods.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("none")}</p>
          ) : (
            <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
              {block.paymentMethods.map((method) => (
                <li key={method.method} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="text-zinc-700">{methodLabel(method.method)}</span>
                  <span className="tabular-nums text-zinc-900">
                    {amount(method.totalMinor)} <span className="text-zinc-500">({method.count})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2">
          <SectionTitle>{t("refundMethods")}</SectionTitle>
          {block.refundMethods.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("none")}</p>
          ) : (
            <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
              {block.refundMethods.map((method) => (
                <li key={method.method} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="text-zinc-700">{methodLabel(method.method)}</span>
                  <span className="tabular-nums text-zinc-900">
                    {amount(method.totalMinor)} <span className="text-zinc-500">({method.count})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2">
          <SectionTitle>{t("payInOut")}</SectionTitle>
          <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
            <li className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="text-zinc-700">{t("payIn")}</span>
              <span className="tabular-nums text-zinc-900">
                {amount(block.payIns.totalMinor)} <span className="text-zinc-500">({block.payIns.count})</span>
              </span>
            </li>
            <li className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="text-zinc-700">{t("payOut")}</span>
              <span className="tabular-nums text-zinc-900">
                {amount(block.payOuts.totalMinor)} <span className="text-zinc-500">({block.payOuts.count})</span>
              </span>
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionTitle>{t("bestSellers")}</SectionTitle>
          {block.bestSellers.length === 0 ? (
            <p className="text-sm text-zinc-500">{t("none")}</p>
          ) : (
            <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
              {block.bestSellers.map((item) => (
                <li key={`${item.itemName}-${item.quantity}`} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0 truncate text-zinc-700">{item.itemName}</span>
                  <span className="shrink-0 tabular-nums text-zinc-900">
                    {amount(item.netMinor)} <span className="text-zinc-500">× {item.quantity}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </article>
  );
}

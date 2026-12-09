"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { savePosSettings, type PosSettings } from "@/lib/actions/pos-settings";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import { bpsToPercentString } from "@/lib/pos/settings";

type Props = {
  businessId: string;
  backHref: string;
  initialSettings: PosSettings | null;
  currencyLocked?: boolean;
};

export function PosSettingsForm({ businessId, backHref, initialSettings, currencyLocked = false }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosErrors");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [currency, setCurrency] = useState(initialSettings?.currency ?? "");
  const [pricesIncludeTax, setPricesIncludeTax] = useState(initialSettings?.prices_include_tax ?? false);
  const [taxRatePercent, setTaxRatePercent] = useState(
    initialSettings ? bpsToPercentString(initialSettings.tax_rate_bps) : "0"
  );
  const [taxLabel, setTaxLabel] = useState(initialSettings?.tax_label ?? "");
  const [taxCountryCode, setTaxCountryCode] = useState(initialSettings?.tax_country_code ?? "");
  const [allowUntrackedItems, setAllowUntrackedItems] = useState(initialSettings?.allow_untracked_items ?? false);
  const [offlineEnabled, setOfflineEnabled] = useState(initialSettings?.offline_enabled ?? false);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await savePosSettings(businessId, {
        currency,
        prices_include_tax: pricesIncludeTax,
        tax_rate_percent: taxRatePercent,
        tax_label: taxLabel || null,
        tax_country_code: taxCountryCode || null,
        allow_untracked_items: allowUntrackedItems,
        offline_enabled: offlineEnabled,
      });
      if (!result.success) {
        setError(te(toPosErrorMessageKey(result.messageKey) as never));
        return;
      }
      setSaved(true);
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href={backHref} className="text-sm text-zinc-600 hover:text-zinc-900">
          {t("backToPos")}
        </Link>
        <h1 className="mt-2 text-xl font-black">{t("settingsTitle")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("settingsIntro")}</p>
      </div>

      <form onSubmit={onSubmit} className="max-w-2xl space-y-6">
        <div className="space-y-2">
          <Label htmlFor="pos-currency">{t("currency")}</Label>
          <Input
            id="pos-currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            placeholder={t("currencyPlaceholder")}
            maxLength={3}
            autoComplete="off"
            readOnly={currencyLocked}
            aria-readonly={currencyLocked}
          />
          <p className="text-xs text-zinc-500">{currencyLocked ? t("currencyLockedNote") : t("currencyHelp")}</p>
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-zinc-200 pb-4">
          <div>
            <Label htmlFor="pos-prices-include-tax">{t("pricesIncludeTax")}</Label>
          </div>
          <Switch id="pos-prices-include-tax" checked={pricesIncludeTax} onCheckedChange={setPricesIncludeTax} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="pos-tax-rate">{t("taxRatePercent")}</Label>
          <Input
            id="pos-tax-rate"
            value={taxRatePercent}
            onChange={(e) => setTaxRatePercent(e.target.value)}
            inputMode="decimal"
            placeholder="0"
          />
          <p className="text-xs text-zinc-500">{t("taxRateHelp")}</p>
        </div>

        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pos-tax-label">{t("taxLabel")}</Label>
            <Input id="pos-tax-label" value={taxLabel} onChange={(e) => setTaxLabel(e.target.value)} maxLength={40} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pos-tax-country">{t("taxCountryCode")}</Label>
            <Input
              id="pos-tax-country"
              value={taxCountryCode}
              onChange={(e) => setTaxCountryCode(e.target.value.toUpperCase())}
              maxLength={2}
              placeholder={t("taxCountryPlaceholder")}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-zinc-200 pb-4">
          <Label htmlFor="pos-allow-untracked">{t("allowUntrackedItems")}</Label>
          <Switch id="pos-allow-untracked" checked={allowUntrackedItems} onCheckedChange={setAllowUntrackedItems} />
        </div>

        <div className="flex items-center justify-between gap-4 border-b border-zinc-200 pb-4">
          <Label htmlFor="pos-offline">{t("offlineEnabled")}</Label>
          <Switch id="pos-offline" checked={offlineEnabled} onCheckedChange={setOfflineEnabled} />
        </div>

        {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null}
        {saved ? <p className="text-sm text-green-700">{t("saved")}</p> : null}

        <div>
          <Button type="submit" disabled={isPending}>
            {isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </form>
    </div>
  );
}

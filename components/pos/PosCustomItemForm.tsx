"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_ADJ_DIGITS, parseAdjustmentText } from "@/lib/pos/line-adjust";

type Props = {
  currency: string;
  disabled: boolean;
  onAdd: (name: string, priceMinor: string) => void;
};

export function PosCustomItemForm({ currency, disabled, onAdd }: Props) {
  const t = useTranslations("Pos");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [errorKey, setErrorKey] = useState<"customNameInvalid" | "adjInvalid" | null>(null);

  function submit() {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 200) {
      setErrorKey("customNameInvalid");
      return;
    }
    const parsed = parseAdjustmentText(price, currency, MAX_ADJ_DIGITS);
    if (!parsed.ok || parsed.minor === null) {
      setErrorKey("adjInvalid");
      return;
    }
    setErrorKey(null);
    onAdd(trimmedName, parsed.minor);
    setName("");
    setPrice("");
  }

  return (
    <div className="space-y-3 border-t border-zinc-200 pt-4">
      <h3 className="text-sm font-semibold text-zinc-900">{t("customTitle")}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="pos-custom-name">{t("customNameLabel")}</Label>
          <Input
            id="pos-custom-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setErrorKey(null);
            }}
            maxLength={200}
            className="h-12"
            autoComplete="off"
            disabled={disabled}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="pos-custom-price">{t("adjPriceLabel")}</Label>
          <Input
            id="pos-custom-price"
            value={price}
            onChange={(e) => {
              setPrice(e.target.value);
              setErrorKey(null);
            }}
            inputMode="decimal"
            className="h-12"
            autoComplete="off"
            disabled={disabled}
          />
        </div>
      </div>
      {errorKey ? (
        <p className="text-sm text-red-600" role="alert">{t(errorKey)}</p>
      ) : null}
      <Button type="button" variant="outline" className="h-12" onClick={submit} disabled={disabled}>
        {t("customAdd")}
      </Button>
    </div>
  );
}

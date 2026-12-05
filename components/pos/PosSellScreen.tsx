"use client";

import { useReducer } from "react";
import { useTranslations } from "next-intl";
import type { PosCatalog } from "@/lib/pos/types";
import { cartReducer, createEmptyCart, type SellSettings } from "@/lib/pos/cart";
import { PosCatalogPanel } from "@/components/pos/PosCatalogPanel";
import { PosCartPanel } from "@/components/pos/PosCartPanel";

type Props = {
  businessId: string;
  registerId: string;
  settings: SellSettings;
  initialCatalog: PosCatalog;
};

export function PosSellScreen({ businessId, registerId, settings, initialCatalog }: Props) {
  const t = useTranslations("Pos");
  const [cart, dispatch] = useReducer(cartReducer, undefined, createEmptyCart);

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <PosCatalogPanel
            businessId={businessId}
            registerId={registerId}
            currency={settings.currency}
            initialCatalog={initialCatalog}
            cartLineCount={cart.lines.length}
            onAddItem={(item) => dispatch({ type: "ADD_ITEM", item })}
          />
        </div>
        <div className="space-y-4">
          <PosCartPanel cart={cart} settings={settings} dispatch={dispatch} />
          <p className="text-xs text-zinc-500">{t("cartPaymentSoon")}</p>
        </div>
      </div>
    </div>
  );
}

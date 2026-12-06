import "server-only";

import { getPosSettings } from "@/lib/actions/pos-settings";
import { listPosCatalog } from "@/lib/actions/pos-catalog";
import { toPosErrorMessageKey } from "@/lib/pos/error-key";
import type { PosCatalog } from "@/lib/pos/types";
import { toSellSettings, type SellSettings } from "@/lib/pos/cart";

export type PosSellData =
  | { ok: true; settings: SellSettings; catalog: PosCatalog; allowUntrackedItems: boolean }
  | { ok: false; messageKey: string };

export async function loadPosSellData(
  businessId: string,
  registerId: string,
): Promise<PosSellData> {
  try {
    const [settingsRes, catalogRes] = await Promise.all([
      getPosSettings(businessId),
      listPosCatalog({ businessId, registerId, query: null, limit: 50, offset: 0 }),
    ]);

    if (!settingsRes.success) {
      return { ok: false, messageKey: toPosErrorMessageKey(settingsRes.code ?? "generic_error") };
    }
    if (!settingsRes.data) {
      return { ok: false, messageKey: "pos_settings_missing" };
    }
    if (!catalogRes.success) {
      return { ok: false, messageKey: toPosErrorMessageKey(catalogRes.code ?? "generic_error") };
    }

    return {
      ok: true,
      settings: toSellSettings(settingsRes.data),
      catalog: catalogRes.data,
      allowUntrackedItems: settingsRes.data.allow_untracked_items === true,
    };
  } catch {
    console.error("[loadPosSellData] unexpected failure");
    return { ok: false, messageKey: "generic_error" };
  }
}

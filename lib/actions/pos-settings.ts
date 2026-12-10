"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosPermissions } from "@/lib/staff/pos-access-server";
import { normalizePosCurrency, percentStringToBps } from "@/lib/pos/settings";
import { logPosError, mapPosError, posFail, posOk, type PosActionResult } from "@/lib/pos/errors";

export type PosSettings = {
  business_id: string;
  currency: string;
  prices_include_tax: boolean;
  tax_rate_bps: number;
  tax_label: string | null;
  tax_country_code: string | null;
  allow_untracked_items: boolean;
  offline_enabled: boolean;
};

export type SavePosSettingsInput = {
  currency: string;
  prices_include_tax: boolean;
  tax_rate_percent: string;
  tax_label: string | null;
  tax_country_code: string | null;
  allow_untracked_items: boolean;
  offline_enabled: boolean;
};

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return v.length ? v : null;
}

export async function getPosSettings(businessId: string): Promise<PosActionResult<PosSettings | null>> {
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_settings")
    .select("business_id, currency, prices_include_tax, tax_rate_bps, tax_label, tax_country_code, allow_untracked_items, offline_enabled")
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) {
    logPosError("getPosSettings", error);
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") return posFail("generic_error");
    return posFail(mapped.code, mapped.messageKey);
  }
  return posOk((data as PosSettings | null) ?? null);
}

export async function savePosSettings(
  businessId: string,
  input: SavePosSettingsInput
): Promise<PosActionResult<{ saved: true }>> {
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return posFail("not_allowed");
  const permissions = await getPosPermissions(businessId);
  if (!permissions.canManage) return posFail("not_allowed");

  const currency = normalizePosCurrency(input.currency);
  if (!currency) return posFail("pos_bad_currency");

  const taxRateBps = percentStringToBps(String(input.tax_rate_percent ?? ""));
  if (taxRateBps === null) {
    return posFail("pos_bad_tax_rate");
  }

  const taxLabel = cleanText(input.tax_label);
  if (taxLabel && taxLabel.length > 40) {
    return posFail("pos_bad_tax_label");
  }
  const rawCountry = cleanText(input.tax_country_code);
  const taxCountry = rawCountry ? rawCountry.toUpperCase() : null;
  if (taxCountry && !/^[A-Z]{2}$/.test(taxCountry)) {
    return posFail("pos_bad_tax_country");
  }

  const supabase = await createSupabaseServer();
  const { error } = await supabase.rpc("pos_upsert_settings", {
    p_business_id: businessId,
    p_currency: currency,
    p_prices_include_tax: Boolean(input.prices_include_tax),
    p_tax_rate_bps: taxRateBps,
    p_tax_label: taxLabel,
    p_tax_country_code: taxCountry,
    p_allow_untracked_items: Boolean(input.allow_untracked_items),
    p_offline_enabled: Boolean(input.offline_enabled),
  });

  if (error) {
    logPosError("savePosSettings", error);
    const mapped = mapPosError(error);
    if (mapped.code === "pos_unknown") return posFail("generic_error");
    return posFail(mapped.code, mapped.messageKey);
  }

  revalidatePath("/dashboard/org");
  revalidatePath("/dashboard/businesses");
  revalidatePath("/dashboard/inventory");
  return posOk({ saved: true });
}

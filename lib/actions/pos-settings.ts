"use server";

import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase-server";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { normalizePosCurrency, percentStringToBps } from "@/lib/pos/settings";
import type { ActionResult } from "@/lib/actions/staff-members";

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

export async function getPosSettings(businessId: string): Promise<ActionResult<PosSettings | null>> {
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return { success: false, error: auth.error, code: "not_allowed" };

  const supabase = await createSupabaseServer();
  const { data, error } = await supabase
    .from("pos_settings")
    .select("business_id, currency, prices_include_tax, tax_rate_bps, tax_label, tax_country_code, allow_untracked_items, offline_enabled")
    .eq("business_id", businessId)
    .maybeSingle();

  if (error) return { success: false, error: error.message, code: "read_failed" };
  return { success: true, data: (data as PosSettings | null) ?? null };
}

export async function savePosSettings(
  businessId: string,
  input: SavePosSettingsInput
): Promise<ActionResult<{ saved: true }>> {
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return { success: false, error: auth.error, code: "not_allowed" };

  const currency = normalizePosCurrency(input.currency);
  if (!currency) return { success: false, error: "Invalid currency.", code: "pos_bad_currency" };

  const taxRateBps = percentStringToBps(String(input.tax_rate_percent ?? ""));
  if (taxRateBps === null) {
    return { success: false, error: "Tax rate must be between 0 and 100 with up to 2 decimals.", code: "pos_bad_tax_rate" };
  }

  const taxLabel = cleanText(input.tax_label);
  if (taxLabel && taxLabel.length > 40) {
    return { success: false, error: "Tax label is too long.", code: "pos_bad_tax_label" };
  }
  const rawCountry = cleanText(input.tax_country_code);
  const taxCountry = rawCountry ? rawCountry.toUpperCase() : null;
  if (taxCountry && !/^[A-Z]{2}$/.test(taxCountry)) {
    return { success: false, error: "Tax country code must be 2 letters.", code: "pos_bad_tax_country" };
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
    const hint = (error as { hint?: string }).hint;
    return {
      success: false,
      error: hint || error.message || "Could not save POS settings.",
      code: hint || "save_failed",
    };
  }

  revalidatePath("/dashboard/org");
  revalidatePath("/dashboard/businesses");
  revalidatePath("/dashboard/inventory");
  return { success: true, data: { saved: true } };
}

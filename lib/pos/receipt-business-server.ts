/**
 * Approved exception to the POS session-client-only rule: one narrow read of
 * id,name after the caller has passed the staff and POS gates. Same read the
 * business layout does. Do not use elsewhere.
 *
 * This file is the only place under lib/pos that may hold the service-role
 * client for receipts (see pos-receipt-guards.test.ts for the pinned list).
 */
import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * Returns the trimmed business display name, or null when the row is missing,
 * the name is blank, or the read fails. Never throws: a receipt without a
 * business name falls back to the generic receipt label.
 */
export async function readBusinessNameForReceipt(businessId: string): Promise<string | null> {
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("businesses")
      .select("id, name")
      .eq("id", businessId)
      .maybeSingle();

    if (error) return null;
    const name = data?.name;
    if (typeof name !== "string") return null;
    const trimmed = name.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

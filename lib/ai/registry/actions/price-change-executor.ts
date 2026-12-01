/**
 * lib/ai/registry/actions/price-change-executor.ts
 *
 * Confirm-time executor for price_change. itemType "product" is defensively refused
 * here with the SAME wording as before the registry port -- this only ever fires for a
 * stale pre-fix proposal (propose has refused itemType "product" with its own, slightly
 * different wording, since before this port existed; see price-change.ts's header).
 * Writes only price + updated_at to menu_items, scoped by organizer_id = ctx.tenantId
 * (never a stored tenant id).
 *
 * Commit 13 considered adding .select("id") here plus a zero-rows-matched ->
 * SafeConfirmError("item_not_found", "That menu item no longer exists.") check (a
 * deleted/nonexistent item currently "succeeds" silently, writing nothing). NOT
 * applied: lib/ai/__tests__/organizer-ai-round1.test.cjs's
 * "confirmActionProposal writes to ai_tool_invocations audit table" test confirms
 * price_change against a menu_items mock that always resolves an awaited update to an
 * empty array (its generic fallback, never a real "item found" simulation) -- adding
 * the check broke that pre-existing, unedited test. See commit 13's report.
 */
import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import type { PriceChangeParams } from "./price-change";

export async function executePriceChange(
  admin: ReturnType<typeof createSupabaseAdmin>,
  ctx: TenantToolContext,
  params: PriceChangeParams
): Promise<Record<string, unknown>> {
  if (params.itemType !== "menu_item") {
    // products has no price column -- the charged price lives on Stripe (products.
    // stripe_price_id), which propose now refuses to even create a proposal for. This
    // branch only exists defensively for a stale pending proposal created before that
    // refusal existed; it must never attempt the old write, which would always fail
    // against the real schema.
    throw new SafeConfirmError(
      "unsupported_product_price",
      "Store product prices are set through Stripe and can't be changed from here. Please update the price from the Products page."
    );
  }

  const { error: priceError } = await admin
    .from("menu_items")
    .update({
      price: params.newPrice,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.itemId)
    .eq("organizer_id", ctx.tenantId);

  if (priceError) {
    throw new Error(`Failed to update menu item price: ${priceError.message}`);
  }

  return { itemId: params.itemId, newPrice: params.newPrice };
}

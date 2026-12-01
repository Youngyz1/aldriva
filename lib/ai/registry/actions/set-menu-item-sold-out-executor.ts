/**
 * lib/ai/registry/actions/set-menu-item-sold-out-executor.ts
 *
 * The DB fetch + column-limited update for setMenuItemSoldOut, exactly as before the
 * registry port: fetch the item scoped by organizer_id (tenant isolation, cross-tenant
 * never matches), then write only is_sold_out + updated_at. Never writes price or any
 * other column. Server-only: creates its own admin client (same as the pre-port
 * function did), since FreeActionDefinition.execute's signature carries no admin param.
 */
import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import type { SetMenuItemSoldOutParams } from "./set-menu-item-sold-out";

export async function executeSetMenuItemSoldOut(
  params: SetMenuItemSoldOutParams,
  ctx: TenantToolContext
): Promise<Record<string, unknown>> {
  const admin = createSupabaseAdmin();

  const { data: item, error: fetchError } = await admin
    .from("menu_items")
    .select("id, name, is_sold_out")
    .eq("id", params.menuItemId)
    .eq("organizer_id", ctx.tenantId)
    .maybeSingle();

  if (fetchError || !item) {
    throw new Error("Menu item not found in this organization.");
  }

  const { error: updateError } = await admin
    .from("menu_items")
    .update({
      is_sold_out: params.isSoldOut,
      updated_at: new Date().toISOString(),
    })
    .eq("id", params.menuItemId)
    .eq("organizer_id", ctx.tenantId);

  if (updateError) {
    throw new Error(`Failed to update menu item: ${updateError.message}`);
  }

  return {
    success: true,
    menuItemId: item.id,
    itemName: item.name,
    isSoldOut: params.isSoldOut,
    message: `Menu item "${item.name}" is now marked as ${params.isSoldOut ? "sold out" : "available"}.`,
  };
}

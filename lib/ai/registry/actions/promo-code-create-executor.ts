/**
 * lib/ai/registry/actions/promo-code-create-executor.ts
 *
 * Confirm-time executor for promo_code_create, moved verbatim from
 * lib/actions/organizer-ai.ts's old branch: same no_currency SafeConfirmError, same
 * percent-vs-fixed_amount payload shape. Inserts into promo_codes with
 * tenant_id = ctx.tenantId only -- never a stored param.
 */
import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { loadLiveBusinessSettings } from "@/lib/ai/organizer-knowledge";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import type { PromoCodeCreateParams } from "./promo-code-create";

export async function executePromoCodeCreate(
  admin: ReturnType<typeof createSupabaseAdmin>,
  ctx: TenantToolContext,
  params: PromoCodeCreateParams
): Promise<Record<string, unknown>> {
  const insertPayload: Record<string, unknown> = {
    tenant_id: ctx.tenantId,
    code: params.code,
    min_subtotal_minor: Math.round((Number(params.minSpend) || 0) * 100),
    max_uses: params.maxUses ? Number(params.maxUses) : null,
    expires_at: params.expiresAt || null,
    is_active: true,
  };

  if (params.discountType === "percentage") {
    insertPayload.percent_off = Math.round(Number(params.discountValue));
  } else {
    const liveSettings = await loadLiveBusinessSettings(ctx.tenantId);
    const currency = (liveSettings?.currency || "").trim().toUpperCase();
    if (!currency || currency.length < 3) {
      throw new SafeConfirmError(
        "no_currency",
        "Cannot create a fixed-amount promo code because no business currency is set. Set currency in your website/business settings first."
      );
    }
    insertPayload.fixed_off_minor = Math.round(Number(params.discountValue) * 100);
    insertPayload.fixed_currency = currency;
  }

  const { data: promo, error: promoError } = await admin
    .from("promo_codes")
    .insert(insertPayload)
    .select("id, code")
    .single();

  if (promoError) {
    throw new Error(`Failed to create promo code: ${promoError.message}`);
  }

  return { promoId: promo.id, code: promo.code };
}

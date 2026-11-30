/**
 * lib/ai/registry/actions/promo-code-create.ts
 *
 * ActionDefinition for promo_code_create. code/discountValue carry today's real
 * propose-time rules (single source, shared with confirm via resolveFields).
 * discountType is a non-rejecting pass-through, same reasoning as price_change's
 * itemType: no runtime check exists today beyond the TS type, and this port must not
 * add one. minSpend/maxUses/expiresAt default exactly as propose does today
 * (falsy -> 0 / null / null).
 *
 * The percentage-range rule (1-90%) depends on BOTH discountType and discountValue
 * together, and FieldDefinition.validate only ever sees its own field's value -- it
 * lives in validateAll (commit 13), run by resolveFields after every field validator
 * passes, and is called directly by proposePromoCode too (lib/ai/organizer-tools.ts)
 * so propose and confirm share exactly one copy, same error wording. validateAll also
 * now enforces minSpend/maxUses/expiresAt bounds that the per-field validators
 * (deliberately non-rejecting, since they only coerce/default) never checked --
 * cross-field or whole-object rules a single field's validator cannot express.
 *
 * writableColumns includes three money/currency-shaped columns
 * (min_subtotal_minor, fixed_off_minor, fixed_currency) that match column-policy.ts's
 * denylist patterns. Each has its own REVIEWED_WRITE_EXCEPTIONS entry naming exactly
 * "promo_code_create" -- these are not new writes this port introduces; promo_codes
 * has always stored amounts in minor units and an ISO currency code, and this is the
 * live confirm-side write being ported, not a new capability. Reviewed 2026-11-28.
 */
import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import type { ActionDefinition } from "../types";

export interface PromoCodeCreateParams {
  code: string;
  discountType: "percentage" | "fixed_amount";
  discountValue: number;
  minSpend: number;
  maxUses: number | null;
  expiresAt: string | null;
}

export const PROMO_CODE_CREATE_ACTION: ActionDefinition<PromoCodeCreateParams> = {
  type: "promo_code_create",
  toolName: "proposePromoCode",
  table: "promo_codes",
  scope: { kind: "direct", column: "tenant_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    code: {
      validate: (value) => {
        const code = String(value ?? "").trim().toUpperCase();
        if (code.length < 3 || code.length > 20 || !/^[A-Z0-9_-]+$/.test(code)) {
          throw new Error("Promo code must be 3-20 uppercase alphanumeric characters.");
        }
        return code;
      },
    },
    discountType: {
      validate: (value) => String(value ?? "") as "percentage" | "fixed_amount",
    },
    discountValue: {
      validate: (value) => {
        const val = Number(value);
        if (!Number.isFinite(val) || val <= 0) {
          throw new Error("Discount value must be a positive number.");
        }
        return val;
      },
    },
    minSpend: { validate: (value) => (value ? Number(value) : 0) },
    maxUses: { validate: (value) => (value ? Number(value) : null) },
    expiresAt: { validate: (value) => (value || null) as string | null },
  },
  validateAll: (params) => {
    if (params.discountType !== "percentage" && params.discountType !== "fixed_amount") {
      throw new Error("Discount type must be percentage or fixed_amount.");
    }
    if (params.discountType === "percentage" && (params.discountValue < 1 || params.discountValue > 90)) {
      throw new Error("Percentage discount must be between 1% and 90%.");
    }
    if (!Number.isFinite(params.minSpend) || params.minSpend < 0) {
      throw new Error("Minimum spend must be zero or a positive number.");
    }
    if (params.maxUses !== null && (!Number.isInteger(params.maxUses) || params.maxUses <= 0)) {
      throw new Error("Maximum uses must be a positive whole number.");
    }
    if (params.expiresAt !== null && Number.isNaN(Date.parse(params.expiresAt))) {
      throw new Error("Expiration date is invalid.");
    }
  },
  writableColumns: [
    "code",
    "min_subtotal_minor",
    "max_uses",
    "expires_at",
    "is_active",
    "percent_off",
    "fixed_off_minor",
    "fixed_currency",
  ],
};

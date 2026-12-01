import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import type { ActionDefinition } from "./types";

export class FieldValidationError extends Error {
  constructor(public readonly field: string, message: string) {
    super(message);
    this.name = "FieldValidationError";
  }
}

/**
 * Re-runs every def.fields[k].validate against rawParams and returns an object built ONLY
 * from Object.keys(def.fields). Unknown keys in rawParams are dropped. Own properties only
 * (no prototype lookups). A missing key is validated as undefined, so required fields reject.
 * Fails closed on the first invalid field. Throws FieldValidationError (field + the
 * validator's message). rawParams must be a non-null, non-array object, else it throws.
 *
 * After every individual field passes, def.validateAll (if present) runs against the fully
 * resolved object for cross-field rules a single field's validator cannot express. A throw
 * there is wrapped the same way: FieldValidationError("*", message) — "*" marks it as a
 * whole-object rule, not one specific field.
 */
export async function resolveFields<TParams extends object>(
  def: ActionDefinition<TParams>,
  rawParams: unknown,
  ctx: TenantToolContext
): Promise<TParams> {
  if (rawParams === null || typeof rawParams !== "object" || Array.isArray(rawParams)) {
    throw new FieldValidationError("*", "Stored parameters are not a valid object.");
  }
  const source = rawParams as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(def.fields)) {
    const raw = Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined;
    const field = (def.fields as Record<string, { validate: (v: unknown, c: TenantToolContext) => unknown }>)[key];
    try {
      result[key] = await field.validate(raw, ctx);
    } catch (err) {
      throw new FieldValidationError(key, err instanceof Error ? err.message : "Invalid value.");
    }
  }
  const resolved = result as TParams;
  if (def.validateAll) {
    try {
      await def.validateAll(resolved, ctx);
    } catch (err) {
      throw new FieldValidationError("*", err instanceof Error ? err.message : "Invalid value.");
    }
  }
  return resolved;
}

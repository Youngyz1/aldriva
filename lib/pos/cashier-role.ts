import { isUuid } from "./input.ts";

export type EnsureCashierRoleResult = {
  roleId: string;
  created: boolean;
  roleActive: boolean;
  keysAdded: string[];
  extraKeys: string[];
};

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

export function mapEnsureCashierRoleResult(data: unknown): EnsureCashierRoleResult | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const rec = data as Record<string, unknown>;

  const roleId = rec.role_id;
  const created = rec.created;
  const roleActive = rec.role_active;
  const keysAdded = rec.keys_added;
  const extraKeys = rec.extra_keys;

  if (!isUuid(roleId)) return null;
  if (typeof created !== "boolean") return null;
  if (typeof roleActive !== "boolean") return null;
  if (!isStringArray(keysAdded)) return null;
  if (!isStringArray(extraKeys)) return null;

  // Reject unexpected extra validation gaps: ensure no missing/extra handled by strict checks above.
  return {
    roleId,
    created,
    roleActive,
    keysAdded,
    extraKeys,
  };
}

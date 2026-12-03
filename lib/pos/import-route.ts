import "server-only";

import { getCurrentUser } from "@/lib/auth";
import { assertCanAccessBusinessStaffArea } from "@/lib/entity-authz";
import { getPosSettings } from "@/lib/actions/pos-settings";
import { mapPosImportError } from "@/lib/pos/import-errors";
import { jsonError } from "@/lib/pos/import-route-pure";

export { POS_IMPORT_MAX_BYTES, jsonOk, jsonError, readCsvBody, rpcErrorResponse, parseJsonBody } from "@/lib/pos/import-route-pure";

export async function requirePosImportAuth(businessId: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, response: jsonError(401, "unauthorized", "Unauthorized.") };
  const auth = await assertCanAccessBusinessStaffArea(businessId);
  if (!auth.ok) return { ok: false as const, response: jsonError(403, "forbidden", "Forbidden.") };
  return { ok: true as const, userId: user.id };
}

export async function getPosSettingsOrError(businessId: string) {
  const result = await getPosSettings(businessId);
  if (!result.success) {
    return { ok: false as const, response: jsonError(403, "forbidden", "Forbidden.") };
  }
  if (!result.data) {
    const mapped = mapPosImportError({ hint: "pos_settings_missing" });
    return {
      ok: false as const,
      response: jsonError(409, mapped.code, "POS settings are required before importing.", {
        messageKey: mapped.messageKey,
      }),
    };
  }
  return { ok: true as const, settings: result.data };
}

/**
 * lib/ai/registry/rpc-allowlist.ts
 *
 * The only RPC functions a registry entry may call. Anything not listed
 * here is refused by callRegistryRpc. A test asserts no allowlisted name
 * ever matches FORBIDDEN_RPC_NAME_PATTERN — money movement and reversal
 * stay out of the AI's reach structurally, not by convention.
 */

import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";

/** Matches any RPC name shaped like a payout, refund, or payment-recording action. */
export const FORBIDDEN_RPC_NAME_PATTERN =
  /payout|refund|record_.*payment|request_payout|cancel_payout/i;

export const ALLOWED_RPC_FUNCTIONS: readonly string[] = [
  "overview_catalog_counts",
  "overview_sales_rollup",
  "overview_bookings_rollup",
  "overview_events_rollup",
  "overview_donations_rollup",
];

export class RpcNotAllowedError extends Error {}

export function isRpcAllowed(fnName: string): boolean {
  return ALLOWED_RPC_FUNCTIONS.includes(fnName);
}

export async function callRegistryRpc(
  fnName: string,
  args: Record<string, unknown>
): Promise<unknown> {
  if (!isRpcAllowed(fnName)) {
    throw new RpcNotAllowedError(`RPC '${fnName}' is not in ALLOWED_RPC_FUNCTIONS`);
  }
  const admin = createSupabaseAdmin();
  const { data, error } = await admin.rpc(fnName, args);
  if (error) {
    throw new Error(`RPC '${fnName}' failed`);
  }
  return data;
}

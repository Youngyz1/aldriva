/**
 * Per-record demo guard (migrations 296+).
 *
 * A demo fundraiser/event renders its real page, meter, amounts and donor
 * counts, but must never start a payment. This module is the single server
 * decision point: routes that create a donation, payment intent, checkout
 * session, order or ticket call `isDemoRecord()` on the record they already
 * loaded and refuse before any payment provider call or write.
 *
 * Never trust the client — the flag is read from the database row.
 */

export const DEMO_DONATION_BLOCKED =
  "Sample campaign – donations not available.";

export const DEMO_TICKET_BLOCKED =
  "Sample event – tickets are not available.";

export function isDemoRecord(
  record: { is_demo?: boolean | null } | null | undefined
): boolean {
  return record?.is_demo === true;
}

export const TICKET_CHECKOUT_ERROR_KEYS = {
  SEAT_NOT_IN_EVENT: "ticketCheckoutErrors.seatNotInEvent",
  TICKET_TIERS_UNAVAILABLE: "ticketCheckoutErrors.ticketTiersUnavailable",
  SEAT_TIER_UNRESOLVED: "ticketCheckoutErrors.seatTierUnresolved",
  SEAT_TIER_NOT_IN_EVENT: "ticketCheckoutErrors.seatTierNotInEvent",
  SEAT_TIER_MISMATCH: "ticketCheckoutErrors.seatTierMismatch",
  MULTI_SEAT_CHECKOUT_UNSUPPORTED: "ticketCheckoutErrors.multiSeatCheckoutUnsupported",
} as const;

export type TicketCheckoutErrorCode = keyof typeof TICKET_CHECKOUT_ERROR_KEYS;

export function getTicketCheckoutErrorKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!Object.prototype.hasOwnProperty.call(TICKET_CHECKOUT_ERROR_KEYS, value)) return null;
  return TICKET_CHECKOUT_ERROR_KEYS[value as TicketCheckoutErrorCode] ?? null;
}

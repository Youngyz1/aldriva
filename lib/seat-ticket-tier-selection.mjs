/**
 * Resolve a tier for each selected seat from event-owned tier data.
 * Explicit seat assignment wins, then section assignment, then a sole event
 * tier. Ambiguous or invalid assignments remain null for checkout to block.
 */
export function resolveSeatTicketTierSelection(seats, sections, tickets) {
  const validTicketIds = new Set(
    (Array.isArray(tickets) ? tickets : [])
      .map((ticket) => ticket?.id)
      .filter((id) => typeof id === "string" && id.trim().length > 0)
  );
  const onlyTicketId =
    validTicketIds.size === 1 ? validTicketIds.values().next().value : null;
  const sectionRows = Array.isArray(sections) ? sections : [];

  const resolvedSeats = (Array.isArray(seats) ? seats : []).map((seat) => {
    const seatTicketId = seat?.ticket_type_id;
    const section = typeof seat?.section === "string"
      ? sectionRows.find((row) => row?.name === seat.section)
      : null;
    const sectionTicketId = section?.ticket_type_id;
    const resolvedTicketId =
      (typeof seatTicketId === "string" && validTicketIds.has(seatTicketId)
        ? seatTicketId
        : null) ??
      (typeof sectionTicketId === "string" && validTicketIds.has(sectionTicketId)
        ? sectionTicketId
        : null) ??
      onlyTicketId;

    return { ...seat, ticket_type_id: resolvedTicketId };
  });

  return {
    seats: resolvedSeats,
    canCheckout:
      resolvedSeats.length > 0 &&
      resolvedSeats.every(
        (seat) => typeof seat.ticket_type_id === "string" && validTicketIds.has(seat.ticket_type_id)
      ),
  };
}

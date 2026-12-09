export type SeatTicketTierInput = {
  section?: string | null;
  ticket_type_id?: string | null;
  ticket_id?: string | null;
};

export type SeatTicketTierSection = {
  name: string;
  ticket_type_id?: string | null;
};

export type SeatTicketTierTicket = {
  id: string;
};

export type ResolvedSeatTicketTier<TSeat extends SeatTicketTierInput> =
  Omit<TSeat, "ticket_type_id"> & { ticket_type_id: string | null };

export declare function resolveSeatTicketTierSelection<
  TSeat extends SeatTicketTierInput,
>(
  seats: readonly TSeat[],
  sections: readonly SeatTicketTierSection[],
  tickets: readonly SeatTicketTierTicket[],
): {
  seats: ResolvedSeatTicketTier<TSeat>[];
  canCheckout: boolean;
};

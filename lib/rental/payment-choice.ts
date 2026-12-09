export type PaymentChoice = "online" | "pickup";

export function parsePaymentChoice(v: unknown): PaymentChoice | null {
  if (v === "online" || v === "pickup") return v;
  return null;
}

export function offersPaymentChoice(s: {
  paymentPolicy: string;
  allowPayAtPickup: boolean;
}): boolean {
  return (
    s.allowPayAtPickup === true &&
    (s.paymentPolicy === "full_online" || s.paymentPolicy === "advance_online")
  );
}

export function engineChoice(
  choice: PaymentChoice | null,
  s: { paymentPolicy: string; allowPayAtPickup: boolean },
): "pickup" | null {
  if (choice === "pickup" && offersPaymentChoice(s)) return "pickup";
  return null;
}

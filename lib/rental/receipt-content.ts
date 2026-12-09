import type { RentalReceiptData } from "./receipt-data.ts";

export type ReceiptContent = {
  typeLabel: string;
  name: string;
  subtitle: string | null;
  status: { label: string } | null;
  items: { name: string; amount: string | null }[];
  rows: { label: string; value: string; emphasis?: boolean; mono?: boolean }[];
  total: { label: string; value: string } | null;
  note: string | null;
  reference: string | null;
  scanCode: string | null;
};

/** Last 8 characters, uppercase — never a full UUID on the paper. */
function shortReference(value?: string | null): string | null {
  if (!value) return null;
  const compact = value.replace(/[^a-zA-Z0-9]/g, "");
  if (!compact) return null;
  return compact.slice(-8).toUpperCase();
}

function formatUtc(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return (
    date.toLocaleString("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }) + " UTC"
  );
}

function depositNote(
  data: RentalReceiptData,
  money: (amount: number, currency: string) => string
): string {
  if (data.depositRequired > 0) {
    const status = (data.depositStatus || "none").replace(/_/g, " ");
    let note = `Security deposit ${money(data.depositRequired, data.currency)} (collected ${money(data.depositCollected ?? 0, data.currency)}, retained ${money(data.depositRetained ?? 0, data.currency)}, ${status}). Collected separately from rental payment.`;
    if (data.depositRetentionReason) note += ` Reason: ${data.depositRetentionReason}`;
    return note;
  }
  return "No security deposit is required for this booking.";
}

export function rentalReceiptContent(
  d: RentalReceiptData,
  money: (amount: number, currency: string) => string
): ReceiptContent {
  const paidLabel = d.paymentMethod ? "Paid" : "Paid online";
  const rows: ReceiptContent["rows"] = [
    {
      label: "Booking",
      value: d.bookingNumber,
      mono: true,
      emphasis: true,
    },
    { label: "Customer", value: d.customerName },
    { label: "Pickup", value: formatUtc(d.startsAt) },
    { label: "Return", value: formatUtc(d.endsAt) },
    {
      label: "Rental charge",
      value: money(d.rentalAmount, d.currency),
    },
  ];
  if ((d.lateFeeAmount ?? 0) > 0 || (d.lateFeeStatus && d.lateFeeStatus !== "none")) {
    rows.push({ label: "Late fee", value: `${money(d.lateFeeAmount ?? 0, d.currency)} (${(d.lateFeeStatus || "none").replace(/_/g, " ")})` });
  }
  rows.push({ label: paidLabel, value: money(d.amountPaid, d.currency) });
  rows.push({ label: "Balance due", value: money(d.balanceDue, d.currency), emphasis: d.balanceDue > 0 });
  rows.push({ label: "Paid on", value: formatUtc(d.paidAt) });

  if (d.paymentMethod) {
    rows.push({ label: "Method", value: d.paymentMethod });
  }
  const paymentRef = shortReference(d.paymentReference);
  if (paymentRef) {
    rows.push({ label: "Payment ref", value: paymentRef, mono: true });
  }

  const status: ReceiptContent["status"] =
    d.balanceDue <= 0
      ? { label: "Paid" }
      : { label: "Payment received" };

  return {
    typeLabel: "Rental receipt",
    name: d.businessName,
    subtitle: null,
    status,
    items: [],
    rows,
    total: {
      label: paidLabel,
      value: money(d.amountPaid, d.currency),
    },
    note: depositNote(d, money),
    reference: d.bookingNumber,
    scanCode: d.scanCode ?? null,
  };
}

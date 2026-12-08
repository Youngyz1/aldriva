"use client";

import { useState } from "react";
import { AnimatedReceiptPrinter } from "@/components/receipt/AnimatedReceiptPrinter";
import { useReceiptPrinterLabels } from "@/components/receipt/receiptPrinterLabels";
import { rentalReceiptContent } from "@/lib/rental/receipt-content";
import type { RentalReceiptData } from "@/lib/rental/receipt-data";
import { formatMoney } from "@/lib/money";

const SAMPLES: { id: string; name: string; data: RentalReceiptData }[] = [
  {
    id: "short-name",
    name: "Sample 1 (short name)",
    data: {
      bookingNumber: "BK-2026-0001",
      businessName: "Acme Rentals",
      customerName: "Jane Doe",
      startsAt: "2026-06-01T10:00:00.000Z",
      endsAt: "2026-06-03T10:00:00.000Z",
      currency: "USD",
      rentalAmount: 150,
      amountPaid: 150,
      balanceDue: 0,
      paidAt: "2026-06-01T09:00:00.000Z",
      depositRequired: 0,
      depositCollected: 0,
      depositRetained: 0,
      depositStatus: "none",
      depositRetentionReason: null,
      lateFeeAmount: 0,
      lateFeeStatus: "none",
      paymentReference: "pi_1234567890abcdef",
      paymentStatus: "paid",
      scanCode: "K1-ABC123",
    },
  },
  {
    id: "balance-due-deposit-late-fee",
    name: "Sample 2 (balance due + deposit + late fee)",
    data: {
      bookingNumber: "BK-2026-0002",
      businessName: "Acme Rentals and Equipment Services International Group 0001",
      customerName: "ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMN",
      startsAt: "2026-07-10T08:30:00.000Z",
      endsAt: "2026-07-12T08:30:00.000Z",
      currency: "USD",
      rentalAmount: 300,
      amountPaid: 200,
      balanceDue: 100,
      paidAt: "2026-07-10T08:00:00.000Z",
      depositRequired: 100,
      depositCollected: 50,
      depositRetained: 20,
      depositStatus: "retained",
      depositRetentionReason: "Damaged goods",
      lateFeeAmount: 5.5,
      lateFeeStatus: "overdue",
      paymentMethod: "Mobile money",
      paymentReference: "MM-REF-20260710-0002-ABCDEF",
      paymentStatus: "partial",
      scanCode: null,
    },
  },
];

const WIDTHS = [
  { label: "320", value: "320px" },
  { label: "400", value: "400px" },
  { label: "640", value: "640px" },
  { label: "100%", value: "100%" },
] as const;

export default function PreviewClient() {
  const labels = useReceiptPrinterLabels();
  const [sampleId, setSampleId] = useState(SAMPLES[0].id);
  const [width, setWidth] = useState<(typeof WIDTHS)[number]["value"]>("400px");
  const [resetKey, setResetKey] = useState(0);
  const [events, setEvents] = useState<string[]>([]);
  const [tearCount, setTearCount] = useState(0);
  const [tornCount, setTornCount] = useState(0);

  const sample = SAMPLES.find((s) => s.id === sampleId) ?? SAMPLES[0];
  const content = rentalReceiptContent(sample.data, (amount, currency) => formatMoney(amount, currency));

  return (
    <main className="min-h-screen bg-[#f4f1eb] px-4 py-8 text-[#2b2a27]">
      <div className="mx-auto max-w-5xl">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6f6a60]">
          Dev preview
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">
          Animated receipt printer
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[#5e5a52]">
          Temporary Step B preview. Print, then tear the receipt by dragging the paper,
          using the tear button, or pressing Enter/Space while the paper is focused.
        </p>

        <div className="mt-6 flex flex-wrap items-end gap-4">
          <label className="block">
            <span className="block text-xs font-semibold uppercase tracking-[0.12em] text-[#6f6a60]">
              Sample
            </span>
            <select
              value={sampleId}
              onChange={(e) => setSampleId(e.target.value)}
              className="mt-2 min-h-11 rounded-md border border-black/15 bg-white px-3 text-sm text-[#2b2a27]"
            >
              {SAMPLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          <div>
            <span className="block text-xs font-semibold uppercase tracking-[0.12em] text-[#6f6a60]">
              Width
            </span>
            <div className="mt-2 flex flex-wrap gap-2">
              {WIDTHS.map((w) => (
                <button
                  key={w.value}
                  type="button"
                  onClick={() => setWidth(w.value)}
                  className={`min-h-11 rounded-md border px-3 text-sm transition-colors ${
                    width === w.value
                      ? "border-[#2b2a27] bg-[#2b2a27] text-white"
                      : "border-black/15 bg-white text-[#2b2a27] hover:bg-black/5"
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setResetKey((k) => k + 1);
              setEvents([]);
              setTearCount(0);
              setTornCount(0);
            }}
            className="min-h-11 rounded-md border border-black/15 bg-white px-4 text-sm text-[#2b2a27] hover:bg-black/5"
          >
            Reset
          </button>
        </div>

        <div className="mt-8 overflow-x-auto">
          <div
            className="mx-auto border border-dashed border-black/20 bg-[#efece6] p-4"
            style={{ width, maxWidth: "100%" }}
          >
            <AnimatedReceiptPrinter
              key={`${sampleId}-${resetKey}`}
              content={content}
              labels={labels}
              onTear={() => {
                setTearCount((n) => n + 1);
                setEvents((prev) => [`tear @ ${new Date().toLocaleTimeString()}`, ...prev].slice(0, 8));
              }}
              onTorn={() => {
                setTornCount((n) => n + 1);
                setEvents((prev) => [`torn @ ${new Date().toLocaleTimeString()}`, ...prev].slice(0, 8));
              }}
            />
          </div>
        </div>

        <div className="mt-8 rounded-lg border border-black/10 bg-white/60 p-4">
          <div className="text-xs font-semibold uppercase tracking-[0.12em] text-[#6f6a60]">
            Events
          </div>
          <p className="mt-2 text-sm text-[#2b2a27]">
            onTear: <span className="font-semibold">{tearCount}</span> · onTorn:{" "}
            <span className="font-semibold">{tornCount}</span>
          </p>
          {events.length === 0 ? (
            <p className="mt-2 text-sm text-[#5e5a52]">No tear events yet.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm text-[#2b2a27]">
              {events.map((event, i) => (
                <li key={`${event}-${i}`}>{event}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}

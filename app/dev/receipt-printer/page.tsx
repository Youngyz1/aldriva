import { notFound } from "next/navigation";
import PreviewClient from "./PreviewClient";

// Temporary dev-only preview for the animated receipt printer (Step B).
// Not linked from anywhere. 404s in production.
export default function ReceiptPrinterPreviewPage() {
  if (process.env.VERCEL_ENV === "production") {
    notFound();
  }
  return <PreviewClient />;
}

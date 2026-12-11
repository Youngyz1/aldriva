import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { markSubscriberUnsubscribedByEmail } from "@/lib/newsletter";

/**
 * Resend webhook receiver.
 *
 * Only one concern is handled here: when a contact unsubscribes in Resend
 * (including via the unsubscribe link Resend injects into Broadcasts), the
 * platform list is updated too. Resend retries and can deliver the same event
 * more than once; the update is idempotent, so no svix-id store is needed.
 */
export async function POST(request: NextRequest) {
  const apiKey = process.env.RESEND_API_KEY;
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!apiKey || !webhookSecret) {
    console.error("[resend-webhook] RESEND_API_KEY or RESEND_WEBHOOK_SECRET is not configured.");
    return NextResponse.json({ error: "Webhook is not configured." }, { status: 500 });
  }

  const payload = await request.text();
  const resendClient = new Resend(apiKey);
  type WebhookHeaders = Parameters<typeof resendClient.webhooks.verify>[0]["headers"];
  const headers = {
    id: request.headers.get("svix-id") ?? "",
    timestamp: request.headers.get("svix-timestamp") ?? "",
    signature: request.headers.get("svix-signature") ?? "",
  } as WebhookHeaders;

  let event: { type?: string; data?: { email?: string; unsubscribed?: boolean } };
  try {
    event = resendClient.webhooks.verify({
      payload,
      headers,
      webhookSecret,
    }) as unknown as typeof event;
  } catch {
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  const type = event?.type ?? "";
  if (type === "contact.updated" || type === "contact.created") {
    const email = event.data?.email;
    if (event.data?.unsubscribed === true && typeof email === "string") {
      await markSubscriberUnsubscribedByEmail(email);
    }
  }

  return NextResponse.json({ received: true });
}

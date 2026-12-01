import { NextResponse } from "next/server";
import { isVisitorAssistantEnabled } from "@/lib/visitor-assistant/kill-switch";

/**
 * Public status endpoint for the Visitor Assistant launcher.
 * Returns ONLY { enabled: boolean }, fails closed to false, and is never cached.
 */
export async function GET() {
  const siteKeyPresent = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim());
  if (!siteKeyPresent) {
    return NextResponse.json(
      { enabled: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  const enabled = await isVisitorAssistantEnabled().catch(() => false);
  return NextResponse.json(
    { enabled: Boolean(enabled) },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

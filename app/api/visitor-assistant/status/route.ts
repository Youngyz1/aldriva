import { NextResponse } from "next/server";
import { isVisitorAssistantEnabled } from "@/lib/visitor-assistant/kill-switch";

function logStatusDisabled(reason: string) {
  console.warn(`[visitor-assistant] route=status status=200 reason=${reason}`);
}

/**
 * Public status endpoint for the Visitor Assistant launcher.
 * Returns ONLY { enabled: boolean }, fails closed to false, and is never cached.
 */
export async function GET() {
  const siteKeyPresent = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim());
  if (!siteKeyPresent) {
    logStatusDisabled("turnstile_site_key_missing");
    return NextResponse.json(
      { enabled: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  let enabled = false;
  try {
    enabled = await isVisitorAssistantEnabled();
  } catch {
    logStatusDisabled("kill_switch_error");
    return NextResponse.json(
      { enabled: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!enabled) {
    logStatusDisabled("kill_switch_off");
  }

  return NextResponse.json(
    { enabled: Boolean(enabled) },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

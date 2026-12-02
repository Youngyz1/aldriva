import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { DEFAULT_PLATFORM_SETTINGS } from "@/types/platform-settings";

export const VISITOR_ASSISTANT_KILL_SWITCH_KEY = "visitor_assistant_enabled";

/**
 * Fail-closed kill switch for the public Visitor Assistant.
 * Returns true ONLY when the `visitor_assistant_enabled` row in `platform_settings`
 * exists and has the exact value "true". Missing row, unreadable DB, or any other
 * value returns false. Default fallback is also false.
 */
export async function isVisitorAssistantEnabled(): Promise<boolean> {
  const fallback = DEFAULT_PLATFORM_SETTINGS.visitor_assistant_enabled === "true";
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("platform_settings")
      .select("value")
      .eq("key", VISITOR_ASSISTANT_KILL_SWITCH_KEY)
      .maybeSingle();

    if (error || !data) {
      return fallback;
    }

    return data.value === "true";
  } catch {
    return fallback;
  }
}

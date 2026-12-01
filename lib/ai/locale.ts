/**
 * lib/ai/locale.ts
 *
 * Locale resolver for the Organizer AI Assistant's blocked-message text
 * (commit 14a). Reuses the app's existing documented hierarchy (migration_135:
 * profiles.locale -> NEXT_LOCALE cookie -> Accept-Language -> en) via
 * i18n/routing.ts's pure helpers, rather than next-intl's page-locale routing
 * (the AI assistant's pages live outside app/[locale]/, so requestLocale is
 * not naturally available here).
 *
 * Deliberately lazy: call this only once a blocked message actually needs to
 * be rendered (kill switch / rate limit), never on every request — most
 * requests never need a locale decision at all.
 *
 * Each source has its own try/catch: a DB error, an unavailable cookies()/
 * headers() call, or an invalid stored value all fall through to the next
 * source and ultimately to 'en'. This resolver must never throw and must
 * never block the caller's own response.
 */

import { cookies, headers } from "next/headers";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isValidLocale, getLocaleFromAcceptLanguage, type Locale } from "@/i18n/routing";

export async function resolveAiLocale(userId: string): Promise<Locale> {
  let dbLocale: string | null = null;
  try {
    const { data } = await createSupabaseAdmin()
      .from("profiles")
      .select("locale")
      .eq("id", userId)
      .maybeSingle();
    dbLocale = (data as { locale?: string | null } | null)?.locale ?? null;
  } catch {
    dbLocale = null;
  }
  if (isValidLocale(dbLocale)) return dbLocale;

  let cookieLocale: string | null = null;
  try {
    const store = await cookies();
    cookieLocale = store.get("NEXT_LOCALE")?.value ?? null;
  } catch {
    cookieLocale = null;
  }
  if (isValidLocale(cookieLocale)) return cookieLocale;

  let acceptLanguage: string | null = null;
  try {
    const hdrs = await headers();
    acceptLanguage = hdrs.get("accept-language");
  } catch {
    acceptLanguage = null;
  }
  return getLocaleFromAcceptLanguage(acceptLanguage);
}

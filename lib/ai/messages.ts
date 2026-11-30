/**
 * lib/ai/messages.ts
 *
 * Fixed-text catalog for the Organizer AI Assistant's blocked-request flows
 * (kill switch / rate limit). English values are the pre-existing exact
 * strings nothing else in the codebase currently emits for these states —
 * there is nothing to port, this is the first time they exist. Scope for
 * commit 14a is these three keys only; the remaining AI-flow strings
 * (executors, stale checks, role/capability denials, UI chrome) are commit 14b.
 */

export type Locale = "en" | "fr";

export type MessageKey = "ai_disabled" | "ai_writes_paused" | "ai_rate_limited" | "ai_at_capacity";

const CATALOG: Record<MessageKey, Record<Locale, string>> = {
  ai_disabled: {
    en: "The assistant is temporarily unavailable. Please try again later.",
    fr: "L'assistant est temporairement indisponible. Veuillez réessayer plus tard.",
  },
  ai_writes_paused: {
    en: "Changes through the assistant are paused right now. Nothing was changed.",
    fr: "Les modifications via l'assistant sont suspendues pour le moment. Aucune modification n'a été effectuée.",
  },
  ai_rate_limited: {
    en: "You've reached the usage limit. Please try again later.",
    fr: "Vous avez atteint la limite d'utilisation. Veuillez réessayer plus tard.",
  },
  // Commit 15e: shown only for a classified 402/429 provider error
  // (lib/ai/provider-error-diagnostics.ts), never for a timeout or any
  // other provider failure, which keep the existing generic fallback text.
  ai_at_capacity: {
    en: "The assistant is busy right now. Please try again in a minute.",
    fr: "L'assistant est occupé pour le moment. Veuillez réessayer dans une minute.",
  },
};

/** Looks up a catalog key in the given locale, falling back to English for an unknown locale. */
export function t(key: MessageKey, locale: Locale): string {
  return CATALOG[key][locale] ?? CATALOG[key].en;
}

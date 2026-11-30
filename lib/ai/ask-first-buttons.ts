/**
 * lib/ai/ask-first-buttons.ts
 *
 * Commit 15d-2: pure, dependency-free decision logic for the one-tap
 * "Save" / "Don't save" buttons on an ask-first chat message. Kept
 * separate from OrganizerAiChat.tsx (a client component) specifically so
 * the show/hide rule and the EN/FR labels can be unit tested without any
 * React rendering.
 *
 * No "server-only" guard: this is imported directly by a "use client"
 * component and must be safe to bundle for the browser.
 */

export type AskFirstKind = "note_ask_first" | "note_ask_first_list";

export interface AskFirstButtonVisibilityInput {
  /** The message's own askFirstKind, as threaded from SendMessageResult.
   * Anything other than the two known kinds (including undefined/null)
   * means "not an ask-first prompt" -- never show buttons. */
  askFirstKind?: AskFirstKind | null;
  /** True only for the single most recent message in the chat. A reply
   * that scrolled further up the history is stale: the server's own
   * immediacy check (step 2c) would reject a "yes" sent against it anyway,
   * so the buttons must not be offered. */
  isLastMessage: boolean;
  /** True while any sendOrganizerMessageAction call for this chat is
   * in flight (covers both an unrelated new message being sent AND this
   * same prompt's own "yes"/"no" click already underway). */
  isRequestInFlight: boolean;
  /** True once this exact message's buttons have already been clicked
   * once (either Save or Don't save) -- set synchronously by the caller
   * before the click's own request starts, so a second, fast click on the
   * same prompt can never send a second confirmation. */
  isResolved: boolean;
}

/** True only when every condition holds: a real ask-first kind, this is
 * the last message, nothing is in flight, and it has not already been
 * answered once. Any other combination hides the buttons. */
export function shouldShowAskFirstButtons(input: AskFirstButtonVisibilityInput): boolean {
  const hasAskFirstKind =
    input.askFirstKind === "note_ask_first" || input.askFirstKind === "note_ask_first_list";
  return hasAskFirstKind && input.isLastMessage && !input.isRequestInFlight && !input.isResolved;
}

export interface AskFirstButtonLabels {
  save: string;
  dontSave: string;
}

/** EN/FR labels for the two buttons. Any locale other than "fr" (including
 * undefined/null) falls back to English, matching every other locale
 * fallback already used across the ask-first flow (e.g. recoverAskFirstLocale). */
export function getAskFirstButtonLabels(locale?: "en" | "fr" | null): AskFirstButtonLabels {
  if (locale === "fr") {
    return { save: "Enregistrer", dontSave: "Ne pas enregistrer" };
  }
  return { save: "Save", dontSave: "Don't save" };
}

/**
 * lib/ai/greeting.ts
 *
 * Commit 14c: a pure, narrow classifier for "is this message nothing but a
 * greeting or small talk" -- used by organizer-assistant-engine.ts's
 * deterministic greeting short-circuit, the same design philosophy as
 * lib/ai/note-command.ts's isNoteCommand and lib/ai/organizer-hours-intent.ts's
 * isHoursCancelMessage: narrow by default, so it returns false the instant
 * there is any word that could be a real request, rather than trying to be
 * clever about what "mostly a greeting" means.
 *
 * English and French. Every known greeting/small-talk phrase must account
 * for the WHOLE message (after stripping punctuation) for this to return
 * true -- "hi" is a greeting, "hi, what's our revenue?" is not.
 */

const GREETING_PHRASES = new Set([
  // English greetings
  "hi", "hii", "hiii", "hello", "helloo", "hey", "heyy", "hiya", "yo", "howdy",
  "good morning", "good afternoon", "good evening", "good day",
  // English thanks
  "thanks", "thank you", "thanks a lot", "thank you very much", "thanks so much",
  "many thanks", "much appreciated", "appreciate it",
  // English small talk
  "how are you", "how are you doing", "how's it going", "hows it going",
  // French greetings
  "bonjour", "salut", "bonsoir", "coucou",
  // French thanks
  "merci", "merci beaucoup", "merci bien",
  // French small talk
  "ca va", "comment ca va", "comment allez vous",
]);

// A greeting word followed by exactly one of these is still nothing but a
// greeting ("hi there", "thanks guys") -- not a real request.
const FILLER_WORDS = new Set(["there", "friend", "team", "everyone", "guys", "folks"]);

/**
 * True when `text` is nothing but a greeting, thanks, or small talk -- in
 * English or French. False for anything else, including a message that
 * STARTS with a greeting but also asks for something real
 * (e.g. "hi, what's our revenue?").
 */
export function isGreetingOnly(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;

  const normalized = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // strip combining accents: "ça va" -> "ca va"
    .replace(/['’]/g, "")
    .replace(/[!?.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return false;

  // Split on commas or "and"/"et" (French "and") so chained small talk
  // ("hi, thanks" / "bonjour et merci") is still recognized segment by
  // segment -- every segment must itself be nothing but small talk.
  const segments = normalized
    .split(/\s*(?:,|\band\b|\bet\b)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return false;

  return segments.every((segment) => {
    if (GREETING_PHRASES.has(segment)) return true;
    const words = segment.split(" ");
    return words.length === 2 && GREETING_PHRASES.has(words[0]) && FILLER_WORDS.has(words[1]);
  });
}

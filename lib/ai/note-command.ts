/**
 * lib/ai/note-command.ts
 *
 * Pure classifier for "is this an explicit note-save command", shared by the
 * store-hours intent gate (organizer-hours-intent.ts) and the knowledge-note
 * tool guard (organizer-knowledge-shared.ts), so a message like "Save a note:
 * we are closed on Sundays" is recognized the same way in both places
 * instead of only one of them -- the gap that let EDIT_VERB_RE/CLOSE_VERB_RE
 * hijack a note command into the deterministic hours shortcut before the
 * note tool was ever reached.
 *
 * Matches only at the start of the message, optionally after a short
 * courtesy lead-in. A directive buried mid-sentence does not count. Bare
 * "note" (no "that") is deliberately NOT a command on its own -- "Please
 * note: we close at 6pm on Sunday." must keep routing as an hours attempt,
 * unchanged. Likewise "please note that ..." is the same idiomatic aside
 * ("FYI"), not a save instruction -- UNLESS "please" itself follows "can
 * you"/"could you" ("can you please note that ..."), which is a genuine
 * command.
 */

const APOS = "['’]";

const LEAD_IN =
  `(?:yes|yeah|yep|ok|okay|please|can\\s+you|could\\s+you|oui|d${APOS}accord|` +
  `s${APOS}il\\s+te\\s+pla[iî]t|s${APOS}il\\s+vous\\s+pla[iî]t)`;

const LEAD_IN_RE = `(?:${LEAD_IN}[,:]?\\s+)*`;

// Lead-ins other than "please"/"can you"/"could you" -- used to detect a
// bare "please note that ..." (with or without one of these in front of
// "please") without also matching "can you please ..."/"could you please ...".
const NON_POLITE_LEAD_IN =
  `(?:yes|yeah|yep|ok|okay|oui|d${APOS}accord|s${APOS}il\\s+te\\s+pla[iî]t|s${APOS}il\\s+vous\\s+pla[iî]t)`;

const PLAIN_PLEASE_NOTE_THAT_RE = new RegExp(
  `^(?:${NON_POLITE_LEAD_IN}[,:]?\\s+)*please[,:]?\\s+note\\s+that\\b`,
  "i"
);

// English ---------------------------------------------------------------
const EN_SAVE_NOTE = `(?:save|add|create)\\s+(?:(?:a|an|the)\\s+)?note(?:\\s+that\\b)?`;
const EN_SAVE_RULE_POLICY =
  `(?:save|add|create|make|record|store|write)\\s+(?:a|an|the|this|our)\\s+(?:note|rule|policy)(?:\\s+that\\b)?`;
// "remember" takes "that", "this:", ":", or a direct clause (excluding "to ...",
// e.g. "Remember to close at 6" which is an action reminder, not a note).
const EN_REMEMBER = `remember(?:\\s+that\\b|\\s+this\\s*:|\\s*:|\\s+(?!to\\b))`;
const EN_NOTE_RECORD_KEEP =
  `(?:note\\s+that\\b|record\\s+that\\b|keep\\s+in\\s+mind\\b(?:\\s+that\\b)?)`;

// French (tu and vous forms; accents optional) ---------------------------
const FR_SAVE_NOTE =
  `(?:enregistre[rz]?|sauvegarde[rz]?|ajoute[rz]?|cr[eé]e[rz]?)\\s+(?:une|la|cette|notre)\\s+(?:note|r[eè]gle|politique)(?:\\s+(?:que\\b|qu${APOS}))?`;
const FR_NOTE_RETIENS =
  `(?:note\\s+(?:que\\b|qu${APOS})|retiens\\s+(?:que\\b|qu${APOS})|souviens-toi\\s+(?:que\\b|qu${APOS})|souvenez-vous\\s+(?:que\\b|qu${APOS}))`;

const DIRECTIVE =
  `(?:${EN_SAVE_NOTE}|${EN_SAVE_RULE_POLICY}|${EN_REMEMBER}|${EN_NOTE_RECORD_KEEP}|${FR_SAVE_NOTE}|${FR_NOTE_RETIENS})`;

const NOTE_COMMAND_RE = new RegExp(`^${LEAD_IN_RE}${DIRECTIVE}`, "i");

const NOTE_COMMAND_EXTRACT_RE = new RegExp(
  `^${LEAD_IN_RE}${DIRECTIVE}\\s*[:\\-–—,]?\\s*([\\s\\S]+)$`,
  "i"
);

// ── Empty-content guard, shared by both extraction paths (this file's own
//    extractNoteCommandWords, and organizer-knowledge-shared.ts's older
//    regex-based fallback for the one shape this classifier excludes). ─────

const EMPTY_CLAUSE_WORDS = new Set([
  "that", "this", "it", "them", "to", "our", "the", "a", "please", "que",
]);

// Any Unicode letter or digit -- accented characters (é, è, ...) count as
// letters, so French clauses are judged by the same rule as English ones.
const HAS_LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;

// The old bare noun-phrase form this guard has always rejected (e.g. "our
// policy", "a note"), unchanged.
const NOUN_PHRASE_ONLY_RE = /^(?:(?:our|this|the|a)\s+)?(?:policy|note|rule|preference)[.!]?$/i;

/**
 * True when `clause` -- the text captured after a note-command directive --
 * has no real content to save: nothing but punctuation, no letter or digit
 * at all; a single leftover connector word ("that", "this", "please", the
 * French "que", ...) with or without trailing punctuation; or the old bare
 * noun-phrase form. Shared so "empty content" means the same thing in both
 * extraction paths.
 */
export function isEmptyNoteClause(clause: string): boolean {
  const c = (clause || "").trim();
  if (!c) return true;
  if (!HAS_LETTER_OR_DIGIT_RE.test(c)) return true;
  const bare = c.replace(/[\s.,!?;:]+$/, "").trim().toLowerCase();
  if (EMPTY_CLAUSE_WORDS.has(bare)) return true;
  if (NOUN_PHRASE_ONLY_RE.test(c)) return true;
  return false;
}

/**
 * True when `text` opens with an explicit save/add/create/remember/note-
 * that style command, in English or French, optionally after a short
 * courtesy lead-in ("yes", "ok", "please", "oui", "d'accord", ...). Content
 * is not evaluated here -- an empty note command (e.g. "Save a note.") is
 * still a note command, so it stays out of the hours shortcut; only
 * extraction (below) decides whether there is anything to store.
 */
export function isNoteCommand(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  if (PLAIN_PLEASE_NOTE_THAT_RE.test(trimmed)) return false;
  return NOTE_COMMAND_RE.test(trimmed);
}

/**
 * Returns the owner's own words after the note command, cut exactly as
 * typed (case, accents, and language preserved -- never translated), or
 * null when there is no command or no substantive clause after it.
 */
export function extractNoteCommandWords(text: string): string | null {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;
  if (PLAIN_PLEASE_NOTE_THAT_RE.test(trimmed)) return null;
  const match = trimmed.match(NOTE_COMMAND_EXTRACT_RE);
  if (!match || !match[1]) return null;
  // The separator between the directive and the clause is optional, so when
  // there is nothing substantive after the directive but a trailing
  // separator character (e.g. "Save a note:" with nothing following), the
  // regex backtracks into capturing that character itself. Strip it rather
  // than return a one-character "note".
  const clause = match[1].trim().replace(/^[:\-–—,]+\s*/, "").trim();
  if (isEmptyNoteClause(clause)) return null;
  return clause;
}

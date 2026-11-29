/**
 * lib/ai/conversational-note.ts
 *
 * Commit 15a: one-candidate ask-first conversational knowledge capture.
 * The owner states a business fact naturally ("we close on Sundays",
 * "parking is behind the building") with no "Save a note:" directive.
 * This module is the pure, deterministic text layer behind that flow:
 *
 *   1. detectAskFirstNoteCandidate -- is the CURRENT message a declarative
 *      statement worth asking about (not a question, not already an
 *      explicit note command, not empty)? If so, the WHOLE message
 *      (verbatim) is the candidate -- 15a never splits a message into
 *      multiple sentences (that is 15b's scope, not built here).
 *   2. isDeclarativeStatement / hasExplicitTime -- also used by the
 *      engine to decide whether an HOURS-shaped message ("we close on
 *      Sundays") should be diverted here instead of the deterministic
 *      hours-edit gate: only when it is declarative AND has no explicit
 *      time. An imperative ("close on Sundays") or a time-qualified
 *      statement ("we close at 6pm on Sundays") keeps today's hours
 *      behavior unchanged.
 *   3. buildAskFirstText / recoverAskFirstCandidate -- the ask-first
 *      reply is ONE fixed, anchored template per locale (en/fr), built by
 *      this deterministic function only -- never by the model. Recovery
 *      re-matches a prior assistant message against the SAME template,
 *      anchored start to end, not a loose search for "any quoted
 *      substring in any assistant message". The caller (the engine) is
 *      responsible for ALSO checking message role ("assistant") and the
 *      stored metadata marker before trusting a recovered candidate --
 *      all three (role, marker, template) are required; this module only
 *      ever supplies the template-matching third of that.
 *   4. containsQuoteChar -- a candidate containing the delimiter
 *      character the template itself uses is never offered, so recovery
 *      can never be ambiguous about where the owner's quoted words end.
 *   5. isNarrowYes -- the SMALL, EXACT confirmation-word list (en/fr).
 *      Anything else is treated as "not a yes" by the caller, which must
 *      then let the turn proceed on the normal path, not retry or re-ask.
 *
 * English-only for isDeclarativeStatement (15a) -- French declarative-
 * statement detection is out of scope, logged not fixed, consistent with
 * every other "defer, don't guess" note already in this codebase.
 */

import { looksLikeQuestion } from "./organizer-knowledge-shared";
import { isNoteCommand } from "./note-command";

// ── Declarative-vs-imperative heuristic ─────────────────────────────────────
//
// Conservative by construction: the DEFAULT for an arbitrary sentence is
// "not declarative" (false). A message only counts as declarative when it
// gives POSITIVE evidence of statement structure --  opens with a known
// subject pronoun/determiner ("we", "our", "the business", "it"), or
// contains a copula verb (is/are/was/were) establishing a subject-plus-
// state shape ("parking IS behind the building"). This is deliberately
// NOT "absence of a known command verb" -- that shape falsely matched
// ordinary instructions this codebase already has tests for ("give me a
// summary", "apply a promo and mark both items sold out", "mark the
// burger sold out", even a bare "yes") because no fixed list of English
// verbs can ever be exhaustive. Requiring positive evidence instead means
// an ordinary request with no subject-plus-state shape is simply never a
// candidate, with no verb list to maintain.
const SUBJECT_STATEMENT_RE =
  /^(?:we(?:'re|\s+are)?|our\b|the\s+business\b|the\s+(?:shop|store|café|cafe|restaurant)\b|it(?:'s|\s+is)?)\b/i;

const COPULA_RE = /\b(?:is|are|'re|was|were)\b/i;

// A hard veto, checked first, for the one shape the positive checks above
// cannot see on their own: a message that OPENS with a command verb but
// also happens to contain a copula later ("Make sure the hours are
// correct") -- defense in depth, not the primary filter (the positive
// requirement above already excludes the vast majority of ordinary
// requests on its own, with no verb list to keep exhaustive).
const IMPERATIVE_LEADING_RE =
  /^(?:please\s+)?(?:change|set|update|adjust|make|open|close|closed|closes|move|extend|shorten|store|save|put)\b/i;

export function isDeclarativeStatement(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return false;
  if (IMPERATIVE_LEADING_RE.test(t)) return false;
  return SUBJECT_STATEMENT_RE.test(t) || COPULA_RE.test(t);
}

// ── Owner-message language detection (ask-first template build only) ───────
//
// Commit 15a-fix: simple deterministic language detection for the owner's
// OWN current message, used to pick which ask-first template to build
// instead of resolveAiLocale (which reads the owner's STORED profile/
// cookie locale -- unrelated to what language this particular message
// happens to be written in; the cause of a live finding where an English
// message got a French ask-first reply because the owner's profile/cookie
// locale was "fr"). Defaults to "en" whenever no French signal is found,
// consistent with resolveAiLocale's own ultimate fallback.
//
// Commit 15a-fix (Gate 2 bugfix): a bare accented-character check
// (previously FRENCH_ACCENT_RE) was removed -- it falsely classified
// ordinary English sentences that merely borrow an accented word
// ("the café is closed on Mondays", "our entrée special is jollof rice",
// "we serve crème brûlée on Fridays") as French. Locale is now decided
// from FRENCH_WORD_RE alone: real French function words/phrases, not the
// mere presence of an accent mark.
const FRENCH_WORD_RE =
  /\b(?:nous|notre|nos|bonjour|salut|bonsoir|merci|vous|sommes|avons|voulez|pouvez|oui|ferm[ée]s?|ouvert[e]?s?)\b|c'est|n'est|s'il|d'accord/i;

export function detectOwnerMessageLocale(text: string): "en" | "fr" {
  const t = (text || "").trim();
  if (!t) return "en";
  if (FRENCH_WORD_RE.test(t)) return "fr";
  return "en";
}

// ── Request-marker veto (detection only) ────────────────────────────────────
//
// Commit 15a-fix: a request-shaped message ("the menu is outdated, please
// update it") can still satisfy isDeclarativeStatement's subject/copula
// check (it has a subject + "is") while actually being a maintenance
// REQUEST, not a fact to note. These markers are checked ANYWHERE in the
// message (not just at the lead, unlike IMPERATIVE_LEADING_RE above) so a
// request clause buried after a declarative lead-in is still caught.
// Vetoing here only ever narrows detectAskFirstNoteCandidate further --
// any message this excludes simply falls through to the normal model
// path, where a real request is still answered or acted on normally.
//
// EN+FR markers (Gate 2): polite/request phrases and action/request verbs
// in both languages. Word boundaries keep matches token-shaped; anywhere
// matching keeps buried request clauses caught.
//
// KNOWN OVER-VETO (accepted tradeoff, not fixed here): the bare action
// verbs (EN: update/fix/change/make/add/remove/set/create; FR:
// modifier/changer/ajouter/supprimer/corriger/créer/réparer/mettre à jour)
// match ANYWHERE, including inside ordinary factual statements that happen
// to use the same verb non-imperatively -- "we make our bread fresh daily",
// "our deposit is set at $200", "we add a service charge", "prices change
// on Fridays" are ALL vetoed by this, even though none of them is a
// request. The consequence is only ever a missed ask-first opportunity
// (the message still reaches the model normally), never a wrong note
// being offered or saved, so this is accepted as-is rather than narrowed
// further.
const REQUEST_MARKER_RE =
  /\b(?:please|can\s+you|could\s+you|i\s+want|i\s+need|update|fix|change|make|add|remove|set|create|s'il\s+vous\s+pla[iî]t|s'il\s+te\s+pla[iî]t|svp|peux-tu|peux\s+tu|pouvez-vous|pouvez\s+vous|pourriez-vous|pourriez\s+vous|je\s+veux|j'ai\s+besoin|j'aimerais|merci\s+de|veuillez|mettre\s+[àa]\s+jour|mets?\s+[àa]\s+jour|modifie[rz]?|modifier|change[rz]?|changer|ajoute[rz]?|ajouter|supprime[rz]?|supprimer|corrige[rz]?|corriger|cr[ée]e[rz]?|cr[ée]er|r[ée]pare[rz]?|r[ée]parer)\b/i;

// ── Explicit-time detection (hours/note carve-out only) ─────────────────────

const EXPLICIT_TIME_RE =
  /\b\d{1,2}(?::[0-5]\d)?\s*(?:am|pm|a\.m\.|p\.m\.)\b|\b([01]?\d|2[0-3]):[0-5]\d\b|\bnoon\b|\bmidnight\b/i;

export function hasExplicitTime(text: string): boolean {
  return EXPLICIT_TIME_RE.test((text || "").trim());
}

// ── Candidate detection (current message) ───────────────────────────────────

/**
 * True when `text` should be offered to the owner as a candidate for the
 * ask-first conversational-note flow: not empty, not a question, not
 * already an explicit note command (that path is unchanged -- the model
 * calls proposeKnowledgeNote directly per the system prompt, no ask-first
 * needed for an unambiguous "remember that ..."), and grammatically
 * declarative. Returns the candidate text (the trimmed whole message,
 * byte-for-byte, never rewritten) or null.
 */
export function detectAskFirstNoteCandidate(text: string): string | null {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;
  if (looksLikeQuestion(trimmed)) return null;
  if (isNoteCommand(trimmed)) return null;
  if (!isDeclarativeStatement(trimmed)) return null;
  if (REQUEST_MARKER_RE.test(trimmed)) return null;
  return trimmed;
}

// ── Quote-character exclusion ───────────────────────────────────────────────

// Straight (U+0022) and curly (U+201C/U+201D) double quotes only -- the
// delimiter the template below actually uses. Apostrophes/single quotes are
// deliberately NOT included: they are extremely common in ordinary English
// ("we're closed") and French ("n'acceptons pas") text and do not collide
// with this delimiter.
const DOUBLE_QUOTE_RE = /["“”]/;

export function containsQuoteChar(text: string): boolean {
  return DOUBLE_QUOTE_RE.test(text || "");
}

// ── Ask-first template (server-built only -- never the model) ──────────────

function askFirstTextEn(candidate: string): string {
  return `I noticed you mentioned: "${candidate}". Want me to save that as a note?`;
}

function askFirstTextFr(candidate: string): string {
  return `J'ai remarqué que vous avez mentionné : "${candidate}". Voulez-vous que j'enregistre cela comme note ?`;
}

export function buildAskFirstText(candidate: string, locale: "en" | "fr"): string {
  return locale === "fr" ? askFirstTextFr(candidate) : askFirstTextEn(candidate);
}

// Anchored start to end (^...$) -- the WHOLE prior assistant message must
// match one of these exactly, not merely contain a quoted substring
// somewhere. A model-authored reply that paraphrases or reorders this
// wording, even closely, fails both and recovers nothing.
const ASK_FIRST_RECOVER_EN = /^I noticed you mentioned: "([^"]*)"\. Want me to save that as a note\?$/;
const ASK_FIRST_RECOVER_FR = /^J'ai remarqué que vous avez mentionné : "([^"]*)"\. Voulez-vous que j'enregistre cela comme note \?$/;

/**
 * Tries the en template, then the fr template, against the WHOLE given
 * text. Returns the captured candidate from whichever matches completely,
 * or null if neither does. Callers must ALSO verify the message's role is
 * "assistant" and its stored metadata carries the "note_ask_first" marker
 * before trusting this -- template matching alone is not provenance.
 */
export function recoverAskFirstCandidate(assistantText: string): string | null {
  const t = assistantText || "";
  const enMatch = t.match(ASK_FIRST_RECOVER_EN);
  if (enMatch) return enMatch[1];
  const frMatch = t.match(ASK_FIRST_RECOVER_FR);
  if (frMatch) return frMatch[1];
  return null;
}

/**
 * Commit 15a-fix: companion to recoverAskFirstCandidate that reports WHICH
 * locale's template matched, so a deterministic reply to the owner (e.g.
 * declining a "no") can be given in the same language the ask-first
 * question was originally asked in, without re-detecting language from a
 * one-word reply like "no"/"non" (far too little signal on its own). Uses
 * the exact same anchored regexes, so it agrees with recoverAskFirstCandidate
 * on every input by construction -- one returns null exactly when the
 * other does.
 */
export function recoverAskFirstLocale(assistantText: string): "en" | "fr" | null {
  const t = assistantText || "";
  if (ASK_FIRST_RECOVER_EN.test(t)) return "en";
  if (ASK_FIRST_RECOVER_FR.test(t)) return "fr";
  return null;
}

// ── Narrow yes list (en/fr) ──────────────────────────────────────────────────

const YES_WORDS = new Set([
  "yes", "yeah", "yep", "yup", "sure", "ok", "okay",
  "oui", "ouais", "d'accord",
]);

/**
 * True only for an EXACT match (after trim/lowercase/trailing-punctuation
 * strip) against a small, fixed confirmation-word list. Anything else --
 * "no", a different statement, a question, a longer sentence that happens
 * to start with "yes" -- is NOT a yes here. The caller must treat a false
 * result as "cancel this ask-first context and proceed on the normal
 * path", never as "ask again" or "assume yes".
 */
export function isNarrowYes(text: string): boolean {
  const t = (text || "")
    .trim()
    .toLowerCase()
    .replace(/[!.?]+$/, "")
    .trim();
  return YES_WORDS.has(t);
}

const NO_WORDS = new Set(["no", "nope", "nah", "non"]);

/**
 * Commit 15a-fix: mirrors isNarrowYes exactly, for the opposite reply.
 * True only for an EXACT match against this small, fixed list. "no
 * thanks", "not now", or any longer sentence is NOT a no here -- the
 * caller must treat a false result (from both isNarrowYes and isNarrowNo)
 * as "cancel this ask-first context and proceed on the normal path",
 * never as "ask again".
 */
export function isNarrowNo(text: string): boolean {
  const t = (text || "")
    .trim()
    .toLowerCase()
    .replace(/[!.?]+$/, "")
    .trim();
  return NO_WORDS.has(t);
}

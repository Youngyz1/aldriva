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
 * Commit 15c: isDeclarativeStatement, looksLikeQuestion, and
 * detectOwnerMessageLocale all recognize French now too (subjects,
 * copulas, leading imperatives, inquiry phrasing, inversion questions) --
 * see each function's own comment for exactly what is and isn't covered.
 */

import { looksLikeQuestion } from "./organizer-knowledge-shared";
import { isNoteCommand } from "./note-command";
import { isDirectHoursEditPhrase } from "./organizer-hours-intent";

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
//
// Commit 15c: French subjects (nous/notre/nos, il y a, ici) added, same
// anchored shape as the English ones. Deliberately NOT "on" (the common
// French impersonal "we") -- it collides with the English preposition
// "on" ("On Fridays, deliveries arrive late." would otherwise flip from
// false to true, a real regression, verified in Gate 1). A bare French
// statement that relies only on "on" as its subject is logged, not
// fixed, same as every other documented gap in this module.
const SUBJECT_STATEMENT_RE =
  /^(?:we(?:'re|\s+are)?|our\b|the\s+business\b|the\s+(?:shop|store|café|cafe|restaurant)\b|it(?:'s|\s+is)?|nous\b|notre\b|nos\b|il\s+y\s+a\b|ici\b)\b/i;

const EN_COPULA_RE = /\b(?:is|are|'re|was|were)\b/i;

// Commit 15c (fix): French copulas (est/sont/était/étaient) are each also
// a plausible English token in isolation ("EST" the timezone, lowercased
// by \i; "a"/"ont" etc. are not in this list, but "est"/"sont" alone are
// common enough false positives -- "send me the report by 5pm EST" has
// no other French signal at all). Unlike the English copula above, a
// French copula match only counts when detectOwnerMessageLocale ALSO
// independently agrees the message is French -- i.e. a strong French
// word, or at least two distinct weak French words, are present
// elsewhere. This does not weaken genuine French detection: of the
// module's own French fixtures that rely on a copula (no subject-prefix
// match at all) -- "le parking est derrière le bâtiment", "la cuisine est
// fermée le lundi", "les clients sont bienvenus..." -- every one already
// contains two or more OTHER French signal words, so the locale check
// still passes independently of the copula itself.
const FR_COPULA_RE = /\b(?:est|sont|était|étaient)\b/i;

// A hard veto, checked first, for the one shape the positive checks above
// cannot see on their own: a message that OPENS with a command verb but
// also happens to contain a copula later ("Make sure the hours are
// correct") -- defense in depth, not the primary filter (the positive
// requirement above already excludes the vast majority of ordinary
// requests on its own, with no verb list to keep exhaustive).
//
// Commit 15c: French leading imperatives/infinitive requests added
// (mets, ajoute(z), change(z), supprime(z), modifie(z), corrige(z),
// crée(z), ferme(z), ouvre(z), répare(z), peux-tu, pouvez-vous,
// pourriez-vous, veuillez, s'il vous/te plaît) -- same role: without this,
// "Mets à jour le menu, il est périmé" would otherwise be misread as
// declarative via the later "est" copula. "mets" (not "met") deliberately,
// so the real English word "met" ("We met our sales goal") is never
// vetoed.
//
// Commit 16c (Bug 2): more leading command verbs (search, tell, show,
// give, list, find, check, send, mark, apply, draft, write, compose,
// help, display) and French (cherche(z), liste(z), vérifie(z)) -- without
// these, "Search our menu items and tell me what is currently available
// or sold out." matched none of the English list above, so the leading
// veto never fired, and the embedded "is" (in "what is currently
// available") made EN_COPULA_RE match further down, below.
const IMPERATIVE_LEADING_RE =
  /^(?:please\s+)?(?:change|set|update|adjust|make|open|close|closed|closes|move|extend|shorten|store|save|put|search|tell|show|give|list|find|check|send|mark|apply|draft|write|compose|help|display)\b|^(?:peux-tu|pouvez-vous|pourriez-vous|s'il\s+(?:vous|te)\s+pla[iî]t|veuillez|mets|ajoute[rz]?|changez|supprime[rz]?|modifie[rz]?|corrige[rz]?|cr[ée]e[rz]?|ferme[rz]?|ouvre[z]?|r[ée]pare[rz]?|cherche[z]?|liste[z]?|v[ée]rifie[z]?)\b/i;

export function isDeclarativeStatement(text: string): boolean {
  const t = (text || "").trim();
  if (!t) return false;
  if (IMPERATIVE_LEADING_RE.test(t)) return false;
  if (SUBJECT_STATEMENT_RE.test(t) || EN_COPULA_RE.test(t)) return true;
  // French copula alone is never enough -- detectOwnerMessageLocale must
  // independently agree the message is French (see FR_COPULA_RE comment).
  return FR_COPULA_RE.test(t) && detectOwnerMessageLocale(t) === "fr";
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
// from FRENCH_STRONG_WORD_RE/FRENCH_WEAK_WORD_RE below: real French
// function words/phrases, not the mere presence of an accent mark.
//
// Commit 15c: a STRONG word (unambiguous on its own, the original list)
// still decides "fr" by itself. A WEAK word (le/la/les/est/sont/dans/
// derrière/avec/sur) -- each one also a plausible English token in
// isolation (an abbreviation like "EST", a place like "LA", the verb
// "pour") -- only counts once at least TWO DISTINCT weak words appear.
// Verified (Gate 1/2): "deliveries run 9am to 5pm EST" (one weak word,
// "est") and "we ship to LA" (one weak word, "la") both stay "en";
// "Le parking est derrière le bâtiment" (three distinct: le/est/derrière)
// is "fr". "pour" is deliberately NOT in the weak list at all -- it is a
// real English verb ("we pour fresh coffee every morning"), and even two
// OTHER weak words alongside it would still correctly fall back to "en"
// once "pour" itself contributes nothing.
const FRENCH_STRONG_WORD_RE =
  /\b(?:nous|notre|nos|bonjour|salut|bonsoir|merci|vous|sommes|avons|voulez|pouvez|oui|ferm[ée]s?|ouvert[e]?s?)\b|c'est|n'est|s'il|d'accord/i;

const FRENCH_WEAK_WORD_RE = /\b(?:le|la|les|est|sont|dans|derrière|avec|sur)\b/gi;

export function detectOwnerMessageLocale(text: string): "en" | "fr" {
  const t = (text || "").trim();
  if (!t) return "en";
  if (FRENCH_STRONG_WORD_RE.test(t)) return "fr";
  const distinctWeakWords = new Set(
    Array.from(t.matchAll(FRENCH_WEAK_WORD_RE), (m) => m[0].toLowerCase())
  );
  return distinctWeakWords.size >= 2 ? "fr" : "en";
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

// Commit 16c (Bug 2): "Search our menu items and tell me what is
// currently available or sold out." opens with "Search" (now caught by
// IMPERATIVE_LEADING_RE above), but "the question is search the menu and
// tell me what we have" does NOT open with an imperative at all -- the
// imperative is mid-sentence ("tell me"). Checked anywhere, same as
// REQUEST_MARKER_RE, so a buried "tell me"/"show me"/"give me"/"let me"
// (or its French equivalent) is still caught regardless of position.
// Deliberately "tell/show/give ME" and "let ME" only -- "tell HIM"/"ask
// her" etc. are not requests directed at the assistant and are not
// vetoed by this (an embedded question elsewhere in such a message is
// instead caught by EMBEDDED_QUESTION_RE below).
const DIRECT_ADDRESS_VETO_RE =
  /\b(?:tell|show|give)\s+me\b|\blet\s+me\b|\bdis-moi\b|\bmontre-moi\b|\bdonne-moi\b/i;

// Commit 16c (Bug 2): catches a disguised question ANYWHERE in the
// message -- the shape neither IMPERATIVE_LEADING_RE nor
// DIRECT_ADDRESS_VETO_RE catches: an embedded "what/which/how/when/
// where/who" immediately followed by "is/are/do/does", not at the lead
// (e.g. "she asked what is on the menu"). Deliberately requires IMMEDIATE
// adjacency (\s+, never a wildcard) -- "we close WHEN the kitchen IS
// empty" contains both words but NOT adjacently ("the kitchen" sits
// between them), so it is correctly left alone and stays a valid fact.
// A looser "both words appear somewhere" version would wrongly veto that
// exact sentence -- verified in Gate 1/2, this is the one design choice
// that matters most here.
const EMBEDDED_QUESTION_RE = /\b(?:what|which|how|when|where|who)\s+(?:is|are|do|does)\b/i;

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
  if (DIRECT_ADDRESS_VETO_RE.test(trimmed)) return null;
  if (EMBEDDED_QUESTION_RE.test(trimmed)) return null;
  return trimmed;
}

// ── Multi-candidate splitting (commit 15b) ──────────────────────────────────
//
// Splits ONLY on hard sentence/line boundaries -- a period/!/? followed by
// whitespace and an UPPERCASE letter, or an unconditional semicolon/newline.
// Deliberately NOT "and"/commas: both are common inside one genuine
// statement ("parking is behind the building and marked with a sign"), and
// splitting on them risks fragmenting one fact into nonsense pieces. The
// uppercase-after-punctuation requirement also means an abbreviation/time
// ("6 p.m.") or an all-lowercase continuation never triggers a false split
// -- the message is simply treated as one segment, which is always the
// safe direction (never a WRONG split, only a possibly-merged one; a
// merged segment still goes through every check below exactly as a single
// message always has).
const SEGMENT_SPLIT_RE = /(?<=[.!?])\s+(?=[A-Z])|[;\n]+/;

export function splitIntoNoteSegments(text: string): string[] {
  return (text || "")
    .split(SEGMENT_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Commit 15b: propose at most this many candidates in one ask-first list;
 * a message producing more than this falls through to the model entirely
 * (no truncation -- never silently drop a fact the owner mentioned). */
const MAX_LIST_CANDIDATES = 5;

export type AskFirstDetection =
  | { kind: "none" }
  | { kind: "single"; candidate: string }
  | { kind: "list"; candidates: string[] };

/**
 * Commit 15b: the one entry point the engine calls for ask-first DETECTION,
 * single or multi. Splits `text` into raw segments; if there is exactly one
 * (no sentence/line boundary found at all, OR the whole trimmed message is
 * otherwise un-splittable), this defers ENTIRELY to the untouched 15a
 * single-candidate path (detectAskFirstNoteCandidate + the quote-char
 * check the engine previously applied alongside it) on the WHOLE trimmed
 * message -- guaranteeing byte-identical behavior for every message 15a
 * already handled, since a single-segment split result is always equal to
 * the whole trimmed message by construction.
 *
 * With two or more raw segments, EVERY segment must independently pass
 * every per-statement check already used elsewhere in this module (not a
 * question, not a note command, declarative, no request marker, no quote
 * character) PLUS the same hours-carve-out condition the engine's step 4b
 * uses for a whole message (isDirectHoursEditPhrase + no explicit time) --
 * an hours-shaped segment is excluded here as a "fact or instruction?"
 * ambiguity the same way a whole hours-shaped message already is. ANY
 * segment failing ANY of these checks returns "none" for the WHOLE
 * message (never a partial list with that segment silently dropped) --
 * the caller's normal fallthrough then reaches the model, which can
 * actually answer or act on whatever that segment needed. More than
 * MAX_LIST_CANDIDATES surviving segments also returns "none" (model),
 * never truncated.
 */
// Gap 35: strips trailing soft punctuation (comma, semicolon, colon) and
// whitespace from a candidate's end, in any order/repetition, stopping at
// the first character outside this set -- so terminal . ! ? are left
// exactly as today (not in this set, never touched). Applied ONLY to the
// final candidate value returned to the caller; every detection check
// above (question/note-command/declarative/request-marker/quote/hours)
// still runs against the original, unstripped segment.
function stripTrailingSoftPunctuation(text: string): string {
  return text.replace(/[,;:\s]+$/, "");
}

export function detectAskFirstCandidates(text: string): AskFirstDetection {
  const trimmed = (text || "").trim();
  if (!trimmed) return { kind: "none" };

  const segments = splitIntoNoteSegments(trimmed);

  if (segments.length <= 1) {
    const candidate = detectAskFirstNoteCandidate(trimmed);
    if (!candidate || containsQuoteChar(candidate)) return { kind: "none" };
    return { kind: "single", candidate: stripTrailingSoftPunctuation(candidate) };
  }

  const candidates: string[] = [];
  for (const segment of segments) {
    if (looksLikeQuestion(segment)) return { kind: "none" };
    if (isNoteCommand(segment)) return { kind: "none" };
    if (!isDeclarativeStatement(segment)) return { kind: "none" };
    if (REQUEST_MARKER_RE.test(segment)) return { kind: "none" };
    if (DIRECT_ADDRESS_VETO_RE.test(segment)) return { kind: "none" };
    if (EMBEDDED_QUESTION_RE.test(segment)) return { kind: "none" };
    if (containsQuoteChar(segment)) return { kind: "none" };
    if (isDirectHoursEditPhrase(segment) && !hasExplicitTime(segment)) return { kind: "none" };
    candidates.push(stripTrailingSoftPunctuation(segment));
  }

  if (candidates.length > MAX_LIST_CANDIDATES) return { kind: "none" };
  return { kind: "list", candidates };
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

// ── Ask-first LIST template (commit 15b, server-built only -- never the
//    model) -- a SEPARATE, differently-worded template from the single-
//    candidate one above, never interchangeable with it. Recovery below
//    only ever matches the shape it was built with: a message built by
//    buildAskFirstText can never be recovered by recoverAskFirstListCandidates,
//    and vice versa, by construction (the literal wording differs), not by
//    a shared discriminator -- this is what keeps kind "note_ask_first"
//    valid only with the single template and kind "note_ask_first_list"
//    valid only with the list template: the caller gates on BOTH the
//    stored kind AND the matching recovery function returning non-null. ──

function askFirstListTextEn(candidates: string[]): string {
  const lines = candidates.map((c, i) => `${i + 1}. "${c}"`).join("\n");
  return `I noticed you mentioned a few things:\n${lines}\nWant me to save these as notes?`;
}

function askFirstListTextFr(candidates: string[]): string {
  const lines = candidates.map((c, i) => `${i + 1}. "${c}"`).join("\n");
  return `J'ai remarqué plusieurs éléments :\n${lines}\nVoulez-vous que j'enregistre ces éléments comme notes ?`;
}

export function buildAskFirstListText(candidates: string[], locale: "en" | "fr"): string {
  return locale === "fr" ? askFirstListTextFr(candidates) : askFirstListTextEn(candidates);
}

// Anchored start to end, same discipline as the single-candidate template
// above. Each list line is captured with [^"\n]* (not [^"]*) -- a candidate
// can never contain an embedded newline here, since the line-by-line parse
// below depends on each "N. "...""  occupying exactly one line.
const ASK_FIRST_LIST_RECOVER_EN =
  /^I noticed you mentioned a few things:\n((?:\d+\. "[^"\n]*"\n)+)Want me to save these as notes\?$/;
const ASK_FIRST_LIST_RECOVER_FR =
  /^J'ai remarqué plusieurs éléments :\n((?:\d+\. "[^"\n]*"\n)+)Voulez-vous que j'enregistre ces éléments comme notes \?$/;
const LIST_LINE_RE = /^\d+\. "([^"\n]*)"$/;

/**
 * Tries the en list template, then the fr list template, against the
 * WHOLE given text, anchored start to end. If the outer shape matches,
 * every captured line must ALSO match the per-line "N. "..."" shape --
 * one malformed line makes the whole thing untrusted (null), never a
 * partial list. Returns null for a text that matches the SINGLE-candidate
 * template instead (different literal wording, never ambiguous).
 */
export function recoverAskFirstListCandidates(assistantText: string): string[] | null {
  const t = assistantText || "";
  const match = t.match(ASK_FIRST_LIST_RECOVER_EN) || t.match(ASK_FIRST_LIST_RECOVER_FR);
  if (!match) return null;
  const lines = match[1].split("\n").filter(Boolean);
  const candidates: string[] = [];
  for (const line of lines) {
    const lineMatch = line.match(LIST_LINE_RE);
    if (!lineMatch) return null;
    candidates.push(lineMatch[1]);
  }
  return candidates.length > 0 ? candidates : null;
}

/** Commit 15b: companion to recoverAskFirstListCandidates, mirroring
 * recoverAskFirstLocale for the list template -- so a list-context decline
 * ("no"/"non") replies in whichever language the list question was asked
 * in. Returns null for a text that matches the single-candidate template
 * instead (recoverAskFirstLocale is strictly for that one). */
export function recoverAskFirstListLocale(assistantText: string): "en" | "fr" | null {
  const t = assistantText || "";
  if (ASK_FIRST_LIST_RECOVER_EN.test(t)) return "en";
  if (ASK_FIRST_LIST_RECOVER_FR.test(t)) return "fr";
  return null;
}

// ── Ask-first LIST confirm-time result text (commit 15b) ───────────────────
//
// Pure formatter: given how many of the recovered candidates actually
// became proposals and why each failure happened, builds the one reply
// text -- never raw exception text (the engine classifies every failure
// into one of these four PLAIN categories before calling this), so a
// failed candidate's reason is always a short, stable phrase, in the same
// language as the rest of the reply.
export type AskFirstListFailureReason = "empty" | "forbidden" | "too_long" | "failed";

export interface AskFirstListFailure {
  candidate: string;
  reason: AskFirstListFailureReason;
}

const PLAIN_REASON_TEXT: Record<AskFirstListFailureReason, { en: string; fr: string }> = {
  empty: { en: "left nothing to save", fr: "n'a rien laissé à enregistrer" },
  forbidden: { en: "restricted content", fr: "contenu restreint" },
  too_long: { en: "too long", fr: "trop long" },
  failed: { en: "couldn't be saved", fr: "n'a pas pu être enregistrée" },
};

export function buildAskFirstListResultText(
  successCount: number,
  totalCount: number,
  failures: AskFirstListFailure[],
  locale: "en" | "fr"
): string {
  const fr = locale === "fr";
  const failureLines = failures
    .map((f) => `- "${f.candidate}" -- ${PLAIN_REASON_TEXT[f.reason][fr ? "fr" : "en"]}`)
    .join("\n");

  if (successCount === 0) {
    return fr
      ? `Je n'ai pas pu enregistrer ces éléments comme notes.\n\n${failureLines}`
      : `I couldn't save any of these as notes.\n\n${failureLines}`;
  }
  if (successCount === totalCount) {
    return fr
      ? `J'ai préparé ${successCount} propositions. Veuillez vérifier les détails ci-dessous et confirmer ou ignorer chaque changement.`
      : `I have drafted ${successCount} proposals. Please review the details below and confirm or dismiss each change.`;
  }
  return fr
    ? `J'ai préparé ${successCount} proposition(s) sur ${totalCount}. Veuillez vérifier et confirmer ou ignorer ci-dessous.\n\nNon enregistré :\n${failureLines}`
    : `I have drafted ${successCount} of ${totalCount} proposals. Please review and confirm or dismiss below.\n\nCouldn't save:\n${failureLines}`;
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

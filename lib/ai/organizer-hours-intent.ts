/**
 * lib/ai/organizer-hours-intent.ts
 *
 * Deterministic store-hours intent detection and time parsing for the Organizer AI
 * Assistant. Replaces model judgment (which was refusing clear instructions like "Open
 * sundays from 10 in the morning to 10 pm" and guessing wrong times for "12 to 10") with
 * plain regex/arithmetic over the owner's own words. The model is never the source of
 * truth for which day/time an hours change applies to — only this parser is.
 */

import { isNoteCommand } from "./note-command";

export const HOURS_DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type HoursDayKey = (typeof HOURS_DAY_KEYS)[number];

const DAY_NAME_TO_KEY: Record<string, HoursDayKey> = {
  mon: "mon",
  monday: "mon",
  lundi: "mon",
  tue: "tue",
  tues: "tue",
  tuesday: "tue",
  mardi: "tue",
  wed: "wed",
  weds: "wed",
  wednesday: "wed",
  mercredi: "wed",
  thu: "thu",
  thur: "thu",
  thurs: "thu",
  thursday: "thu",
  jeudi: "thu",
  fri: "fri",
  friday: "fri",
  vendredi: "fri",
  sat: "sat",
  saturday: "sat",
  samedi: "sat",
  sun: "sun",
  sunday: "sun",
  dimanche: "sun",
};

const DAY_ALTERNATION = Object.keys(DAY_NAME_TO_KEY).sort((a, b) => b.length - a.length).join("|");

export type DaySlot = { open: string; close: string } | { closed: true };

export type HoursIntentResult =
  | { kind: "none" }
  | { kind: "cancel" }
  | { kind: "ask"; question: string }
  | { kind: "proposal"; changedHours: Record<HoursDayKey, DaySlot> };

// ── 1. Time parsing (item 2) ─────────────────────────────────────────────────

interface ParsedTime {
  hour: number; // 0-23
  minute: number;
  /** True when the owner's words pinned AM/PM (or used 24h notation unambiguously). */
  explicit: boolean;
}

function toHHMM(t: ParsedTime): string {
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

/** Parses one time expression. Returns null when the words don't describe a time at all. */
export function parseTimeToken(raw: string): ParsedTime | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  if (s === "noon" || s === "midi") return { hour: 12, minute: 0, explicit: true };
  if (s === "midnight" || s === "minuit") return { hour: 0, minute: 0, explicit: true };

  // "10 in the morning", "10 in the evening", "10 at night"
  let m = s.match(/^(\d{1,2})(?::([0-5]\d))?\s+in\s+the\s+morning$/);
  if (m) return normalizeMeridiem(Number(m[1]), Number(m[2] || 0), "am");
  m = s.match(/^(\d{1,2})(?::([0-5]\d))?\s+in\s+the\s+(?:afternoon|evening)$/);
  if (m) return normalizeMeridiem(Number(m[1]), Number(m[2] || 0), "pm");
  m = s.match(/^(\d{1,2})(?::([0-5]\d))?\s+at\s+night$/);
  if (m) return normalizeMeridiem(Number(m[1]), Number(m[2] || 0), "pm");

  // "9am", "9 am", "9:30pm", "9:30 p.m."
  m = s.match(/^(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\.?$/);
  if (m) return normalizeMeridiem(Number(m[1]), Number(m[2] || 0), m[3] === "a" ? "am" : "pm");

  // French "18h", "18h30", "9h", "9h00"
  m = s.match(/^([01]?\d|2[0-3])\s*h\s*([0-5]\d)?$/);
  if (m) {
    const h = Number(m[1]);
    return { hour: h, minute: Number(m[2] || 0), explicit: h > 12 || h === 0 || Boolean(m[2]) };
  }

  // 24-hour "HH:MM" (unambiguous once hour > 12, or exactly on the hour at 00/12 is still clear
  // in 24h notation because it was written with a colon rather than as a bare number).
  m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (m) return { hour: Number(m[1]), minute: Number(m[2]), explicit: true };

  // Bare number, no am/pm, no colon — ambiguous role/meridiem; resolved by the caller.
  m = s.match(/^(\d{1,2})$/);
  if (m) {
    const h = Number(m[1]);
    if (h <= 23) return { hour: h % 24, minute: 0, explicit: false };
  }

  return null;
}

function normalizeMeridiem(h12: number, minute: number, meridiem: "am" | "pm"): ParsedTime {
  let hour = h12 % 12;
  if (meridiem === "pm") hour += 12;
  return { hour, minute, explicit: true };
}

export type TimeRangeResult =
  | { kind: "range"; open: string; close: string }
  | { kind: "ambiguous" } // a single bare time with no clear open/close role
  | null; // not a time expression at all

/**
 * Parses "A to B" as open-to-close. If close is not after open and neither side pinned
 * am/pm, close gets +12h (so "12 to 10" -> 12:00-22:00, "9 to 7" -> 09:00-19:00) — the
 * natural reading for a business that opens around midday/morning and closes in the evening.
 */
export function parseTimeRange(text: string): TimeRangeResult {
  const s = text.trim().toLowerCase();
  if (!s) return null;

  const rangeMatch = s.match(
    /^(?:de\s+)?(.+?)\s*(?:to|-|–|through|until|till|à|au|jusqu['’]à|jusqu['’]au)\s*(.+)$/
  );
  if (rangeMatch) {
    const a = parseTimeToken(rangeMatch[1].trim());
    const b = parseTimeToken(rangeMatch[2].trim());
    if (!a || !b) return null;

    let closeHour = b.hour;
    const bothImplicit = !a.explicit && !b.explicit;
    // Bare open defaults to AM-ish reading (e.g. "9 to 5" -> 9am), bare close rolls to PM
    // if it would otherwise be <= open — matches "9 to 5" -> 09:00-17:00 and "12 to 10" ->
    // 12:00-22:00 without requiring either side to spell out am/pm.
    const openMinutes = a.hour * 60 + a.minute;
    const closeMinutesAsGiven = closeHour * 60 + b.minute;
    if (bothImplicit && closeMinutesAsGiven <= openMinutes) {
      closeHour = (b.hour + 12) % 24;
    }
    const open = toHHMM({ hour: a.hour, minute: a.minute, explicit: a.explicit });
    const close = toHHMM({ hour: closeHour, minute: b.minute, explicit: b.explicit });
    return { kind: "range", open, close };
  }

  const single = parseTimeToken(s);
  if (single) return { kind: "ambiguous" };
  return null;
}

// ── 2. Day extraction ────────────────────────────────────────────────────────

const DAY_ORDER: readonly HoursDayKey[] = HOURS_DAY_KEYS;

function expandDayRange(fromDay: HoursDayKey, toDay: HoursDayKey): HoursDayKey[] {
  const fromIdx = DAY_ORDER.indexOf(fromDay);
  const toIdx = DAY_ORDER.indexOf(toDay);
  const result: HoursDayKey[] = [];
  let i = fromIdx;
  for (let guard = 0; guard < 7; guard++) {
    result.push(DAY_ORDER[i]);
    if (i === toIdx) break;
    i = (i + 1) % 7;
  }
  return result;
}

function extractDays(text: string): HoursDayKey[] {
  const lower = text.toLowerCase();
  const found = new Set<HoursDayKey>();
  const consumedSpans: Array<[number, number]> = [];

  // Day ranges first ("monday to friday", "mon-fri") so the plain single-day pass below
  // does not also add the endpoints as isolated single-day mentions.
  const rangeRe = new RegExp(
    `\\b(${DAY_ALTERNATION})s?\\b\\s*(?:to|-|–|through|until|à|au|jusqu['’]à|jusqu['’]au)\\s*\\b(${DAY_ALTERNATION})s?\\b`,
    "gi"
  );
  let rm: RegExpExecArray | null;
  while ((rm = rangeRe.exec(lower))) {
    const fromKey = DAY_NAME_TO_KEY[rm[1]];
    const toKey = DAY_NAME_TO_KEY[rm[2]];
    if (fromKey && toKey) {
      for (const d of expandDayRange(fromKey, toKey)) found.add(d);
      consumedSpans.push([rm.index, rm.index + rm[0].length]);
    }
  }

  const singleRe = new RegExp(`\\b(${DAY_ALTERNATION})s?\\b`, "gi");
  let sm: RegExpExecArray | null;
  while ((sm = singleRe.exec(lower))) {
    const insideRange = consumedSpans.some(([start, end]) => sm!.index >= start && sm!.index < end);
    if (insideRange) continue;
    const key = DAY_NAME_TO_KEY[sm[1]];
    if (key) found.add(key);
  }
  return Array.from(found);
}

// ── 3. Message classification ────────────────────────────────────────────────

const CANCEL_RE = /^(?:cancel(?:\s+(?:the\s+)?(?:last\s+)?change)?|never\s*mind|forget\s+it|undo\s+(?:that|it))\b/i;

const QUESTION_START_RE =
  /^(?:what|when|where|are|is|do|does|did|can\s+you\s+(?:tell|show|check)|could\s+you\s+(?:tell|show|check)|show\s+me|tell\s+me|list|check|any)\b/i;

const CLOSE_VERB_RE = /\b(?:close|closed|closes|ferme|fermez|fermons)\b/i;
const EDIT_VERB_RE =
  /\b(?:change|change[rz]?|set|update|adjust|make|open|close|closed|closes|move|extend|shorten|store|save|put|ferme|fermez|fermons|ouvre|ouvrez|ouvrons|modifie[rz]?|mets|mettez|mettons)\b/i;

// Commit 16c (Bug 1): EDIT_VERB_RE/CLOSE_VERB_RE alone was enough to divert
// a message into the deterministic hours flow -- "change the price of
// Jellof Smoky rice to 45" matched "change" with zero other hours-shaped
// evidence at all, and got answered with the hours fallback text instead
// of reaching the model. Requiring at least one of these in ADDITION to
// the edit/close verb narrows the trigger without touching
// parseHoursIntent/parseCompleteInstruction themselves -- a message that
// fails this check never even reaches the parser.
const HOURS_VOCAB_RE = new RegExp(
  `\\bhours?\\b|\\bhoraires?\\b|\\bheures?\\b|\\b(?:${DAY_ALTERNATION})s?\\b`,
  "i"
);
// Local, deliberately not imported from conversational-note.ts's own
// EXPLICIT_TIME_RE -- that file already imports isDirectHoursEditPhrase
// FROM this one, so importing the other way would be circular. Same
// pattern, duplicated on purpose.
const EXPLICIT_TIME_LOCAL_RE =
  /\b\d{1,2}(?::[0-5]\d)?\s*(?:am|pm|a\.m\.|p\.m\.)\b|\b([01]?\d|2[0-3]):[0-5]\d\b|\b(?:[01]?\d|2[0-3])\s*h(?:\s*[0-5]\d)?\b|\bnoon\b|\bmidnight\b|\bmidi\b|\bminuit\b/i;

function hasHoursVocabulary(text: string): boolean {
  return HOURS_VOCAB_RE.test(text) || EXPLICIT_TIME_LOCAL_RE.test(text);
}

// A message naming one of these topics is almost certainly NOT an hours
// edit (price changes, menu/item edits, sold-out toggles, promos,
// discounts) -- EXCEPT when it also carries an "hour(s)" word or an
// explicit clock time (e.g. "update the menu hours to 9am to 5pm" really
// is an hours edit that happens to mention "menu"). The veto is checked
// only when NEITHER of those two hours-specific signals is present.
const NON_HOURS_TOPIC_RE =
  /\bprice\b|\bmenu\b|\bitems?\b|\bsold\s*out\b|\bpromo(?:tion|\s*code)?\b|\bdiscount\b/i;

function namesNonHoursTopicWithoutHoursSignal(text: string): boolean {
  if (!NON_HOURS_TOPIC_RE.test(text)) return false;
  const hasHourWord = /\bhours?\b/i.test(text);
  const hasExplicitTime = EXPLICIT_TIME_LOCAL_RE.test(text);
  return !hasHourWord && !hasExplicitTime;
}

function isQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.endsWith("?")) return true;
  return QUESTION_START_RE.test(t);
}

const AFFIRMATION_RE =
  /^(?:yes|yeah|yep|sure|ok|okay|please\s+do|go\s+ahead|do\s+it|do\s+that|assist\s+me|i\s+want\s+(?:that|it|to)|that\s+works|sounds\s+good|confirm(?:ed)?|please)\b/i;

/**
 * True when `text` reads as a short affirmation ("yes", "assist me", "i want that").
 * Only called after parseCompleteInstruction already returned null for this exact text, so
 * a stray edit-verb word inside an otherwise-vague affirmation (e.g. "I want to OPEN it")
 * does not disqualify it — that case was already proven incomplete on its own.
 */
function looksLikeBareFollowUp(text: string): boolean {
  const t = text.trim();
  if (!t || isQuestion(t)) return false;
  return AFFIRMATION_RE.test(t);
}

/**
 * Attempts to build a complete changedHours instruction from one message (no follow-up
 * resolution). Returns null when the message isn't an hours edit at all.
 */
function parseCompleteInstruction(
  text: string,
  openDays: readonly HoursDayKey[]
): HoursIntentResult | null {
  const t = text.trim();
  if (!t || isQuestion(t)) return null;
  if (!EDIT_VERB_RE.test(t) && !CLOSE_VERB_RE.test(t)) return null;

  const days = extractDays(t);
  // A digit anywhere means a time was mentioned (e.g. "close at 9pm") — that is a closing-TIME
  // change, not a whole-day closure, so it must go through the range parser below instead of
  // being treated as { closed: true }.
  const isCloseInstruction =
    CLOSE_VERB_RE.test(t) &&
    !/\d/.test(t) &&
    !/\b(?:midi|minuit|noon|midnight)\b/i.test(t) &&
    !/\bopen\b/i.test(t.replace(/\bopen(?:ing)?\s+hours?\b/i, ""));

  if (isCloseInstruction) {
    const targetDays = days.length > 0 ? days : openDays;
    if (targetDays.length === 0) return null;
    const changedHours = {} as Record<HoursDayKey, DaySlot>;
    for (const d of targetDays) changedHours[d] = { closed: true };
    return { kind: "proposal", changedHours };
  }

  // Strip a leading "open"/"close" verb + day words before range-matching, so "open sundays
  // from 10 in the morning to 10 pm" and "change hours to 9 to 5" both reduce to the range text.
  const rangeText = t.replace(
    new RegExp(`\\b(?:${DAY_ALTERNATION})s?\\b`, "gi"),
    ""
  );
  const TIME_TOKEN_PART =
    "(?:\\d{1,2}(?::[0-5]\\d)?\\s*(?:[ap]\\.?m\\.?)?(?:\\s+in\\s+the\\s+(?:morning|afternoon|evening))?(?:\\s+at\\s+night)?|(?:[01]?\\d|2[0-3])\\s*h(?:\\s*[0-5]\\d)?|midi|minuit|noon|midnight)";
  const rangeMatch = rangeText.match(
    new RegExp(
      `(${TIME_TOKEN_PART})\\s*(?:to|-|–|through|until|till|à|au|jusqu['’]à|jusqu['’]au)\\s*(${TIME_TOKEN_PART})`,
      "i"
    )
  );

  if (!rangeMatch) {
    // A specific day was named but no time followed — ask. With no day named at all, the
    // message is too vague to treat as a direct instruction (could be a bare affirmation
    // like "I want to open it") — return null and let the caller try follow-up resolution.
    if (days.length > 0) {
      const subject = days.map((d) => HOURS_DAY_LABEL[d]).join(" and ");
      return { kind: "ask", question: `What time should ${subject} be open? For example, "9am to 5pm".` };
    }
    return null;
  }

  const range = parseTimeRange(`${rangeMatch[1]} to ${rangeMatch[2]}`);
  if (!range) {
    return { kind: "ask", question: "What time should that be? For example, \"9am to 5pm\"." };
  }
  if (range.kind === "ambiguous") {
    return { kind: "ask", question: "Is that the opening time, the closing time, or both? For example, \"9am to 5pm\"." };
  }

  const targetDays = days.length > 0 ? days : openDays;
  if (targetDays.length === 0) {
    return { kind: "ask", question: "Which day should that apply to?" };
  }
  const changedHours = {} as Record<HoursDayKey, DaySlot>;
  for (const d of targetDays) changedHours[d] = { open: range.open, close: range.close };
  return { kind: "proposal", changedHours };
}

const HOURS_DAY_LABEL: Record<HoursDayKey, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export function isHoursCancelMessage(text: string): boolean {
  return CANCEL_RE.test((text || "").trim());
}

/**
 * Commit 15a: true when `text` ALONE (ignoring any prior/follow-up
 * context) directly states an hours-edit-shaped action -- the specific
 * sub-case mightBeHoursEdit matches BEFORE it ever considers a bare
 * affirmation's prior message. Exposed separately so the ask-first
 * conversational-note flow can distinguish "this message itself describes
 * an hours action" from "this message merely confirms a PRIOR hours
 * instruction": a bare affirmation that happens to contain an edit-shaped
 * word inside a conversational reply (e.g. "yes i want to open it so
 * assist me") must never be treated as a declarative statement of fact --
 * it is confirming, not stating, and must keep going through
 * mightBeHoursEdit's own bare-affirmation branch unaffected.
 */
export function isDirectHoursEditPhrase(text: string): boolean {
  const current = (text || "").trim();
  if (!current || isQuestion(current) || CANCEL_RE.test(current)) return false;
  if (isNoteCommand(current)) return false;
  if (looksLikeBareFollowUp(current)) return false;
  // Commit 16c (Bug 1): see mightBeHoursEdit's matching comment below --
  // same narrowing, same reasoning, kept identical in both functions.
  if (namesNonHoursTopicWithoutHoursSignal(current)) return false;
  return (EDIT_VERB_RE.test(current) || CLOSE_VERB_RE.test(current)) && hasHoursVocabulary(current);
}

const PENDING_HOURS_ASK_RE = /^What time should .+ be open\?/i;
const BARE_CONFIRM_OR_DENY_RE =
  /^(?:yes|yeah|yep|no|nope|nah|ok|okay|oui|non|d['’]accord)\b[.!]?$/i;

function isFrenchBareReply(text: string): boolean {
  return /^(?:oui|non|d['’]accord)\b/i.test(text.trim());
}

function isPendingHoursClarification(
  lastOwnerMessage: string | null | undefined,
  lastAssistantMessage: string | null | undefined
): boolean {
  const assistant = (lastAssistantMessage || "").trim();
  if (!assistant || !PENDING_HOURS_ASK_RE.test(assistant)) return false;
  const prior = (lastOwnerMessage || "").trim();
  if (!prior || isNoteCommand(prior)) return false;
  const priorResult = parseCompleteInstruction(prior, []);
  return priorResult?.kind === "ask";
}

function extractSingleTimeFromPrior(prior: string): ParsedTime | null {
  const stripped = prior.replace(new RegExp(`\\b(?:${DAY_ALTERNATION})s?\\b`, "gi"), " ");
  const m = stripped.match(
    /(\d{1,2}(?::[0-5]\d)?\s*(?:[ap]\.?m\.?)?(?:\s+in\s+the\s+(?:morning|afternoon|evening))?(?:\s+at\s+night)?|(?:[01]?\d|2[0-3])\s*h(?:\s*[0-5]\d)?|\bmidi\b|\bminuit\b|\bnoon\b|\bmidnight\b)/i
  );
  if (!m) return null;
  return parseTimeToken(m[1]);
}

function resolvePendingHoursTimeFollowUp(
  current: string,
  prior: string,
  openDays: readonly HoursDayKey[]
): HoursIntentResult | null {
  const priorDays = extractDays(prior);
  const targetDays = priorDays.length > 0 ? priorDays : openDays;
  if (targetDays.length === 0) return null;

  const range = parseTimeRange(current);
  if (range?.kind === "range") {
    const changedHours = {} as Record<HoursDayKey, DaySlot>;
    for (const d of targetDays) changedHours[d] = { open: range.open, close: range.close };
    return { kind: "proposal", changedHours };
  }

  const currentSingle = parseTimeToken(current);
  if (!currentSingle) return null;

  const priorSingle = extractSingleTimeFromPrior(prior);
  if (!priorSingle) {
    return {
      kind: "ask",
      question: 'Please share both opening and closing times (for example, "9am to 5pm").',
    };
  }

  const isPriorClose = CLOSE_VERB_RE.test(prior);
  const openToken = isPriorClose ? currentSingle : priorSingle;
  const closeToken = isPriorClose ? priorSingle : currentSingle;

  const changedHours = {} as Record<HoursDayKey, DaySlot>;
  for (const d of targetDays) {
    changedHours[d] = { open: toHHMM(openToken), close: toHHMM(closeToken) };
  }
  return { kind: "proposal", changedHours };
}

/**
 * Cheap, DB-free pre-check for the engine: worth even trying the deterministic hours flow?
 * True for a direct edit/close instruction, or for a bare affirmation ("yes", "assist me")
 * whose prior owner message itself looked like an hours edit attempt. False for everything
 * else, so an unrelated "yes" (e.g. confirming a revenue summary) is never hijacked into an
 * hours question.
 */
export function mightBeHoursEdit(
  currentMessage: string,
  lastOwnerMessage: string | null | undefined,
  lastAssistantMessage?: string | null
): boolean {
  const current = (currentMessage || "").trim();
  if (!current || isQuestion(current) || CANCEL_RE.test(current)) return false;
  // An explicit note command ("Save a note: we are closed on Sundays") must never be
  // hijacked into the hours shortcut, even though its own words can contain
  // EDIT_VERB_RE/CLOSE_VERB_RE matches (e.g. "save", "close").
  if (isNoteCommand(current)) return false;
  // Commit 16c (Bug 1): a bare edit/close verb match ("change", "set",
  // "make", ...) used to be enough on its own -- "change the price of
  // Jellof Smoky rice to 45" matched "change" with zero other hours-shaped
  // evidence and was wrongly answered by the hours fallback text instead
  // of reaching the model. Now also requires hours vocabulary (an
  // "hour(s)" word, "open"/"opening", "close"/"closing", a day name, or an
  // explicit clock time), and is vetoed outright when the message names a
  // non-hours topic (price/menu/item(s)/sold out/promo/discount) with
  // NEITHER an "hour(s)" word NOR an explicit time present -- so "update
  // the menu hours to 9am to 5pm" still reaches the hours flow (it has
  // "hours" and "9am"), but "change the price of Pasta to 45" and "open
  // the menu items page" no longer do.
  if (namesNonHoursTopicWithoutHoursSignal(current)) return false;
  if ((EDIT_VERB_RE.test(current) || CLOSE_VERB_RE.test(current)) && hasHoursVocabulary(current)) return true;

  if (isPendingHoursClarification(lastOwnerMessage, lastAssistantMessage)) {
    if (BARE_CONFIRM_OR_DENY_RE.test(current)) return true;
    if (parseTimeRange(current) !== null) return true;
  }

  if (!looksLikeBareFollowUp(current)) return false;
  // Deliberately NOT the loose EDIT_VERB_RE/CLOSE_VERB_RE test here: "make", "set", "put",
  // "store", "save" etc. are common English words ("how much revenue did we MAKE this
  // month") that would false-positive on a bare verb match. parseCompleteInstruction
  // additionally requires day/time/close structure, so it only says yes when the prior
  // message actually looked like an hours attempt. openDays=[] is fine here — it can only
  // affect which *content* a day-less prior resolves to, never whether it's recognized.
  const prior = (lastOwnerMessage || "").trim();
  // A prior note command is never used as hours context either -- "yes" after "Remember
  // that we close on Sundays" must not be read as continuing an hours edit.
  if (isNoteCommand(prior)) return false;
  return parseCompleteInstruction(prior, []) !== null;
}

/**
 * Main deterministic entry point. `openDays` is the set of currently-open days (from the
 * live hours record), used to resolve "change hours to 9 to 5" (no day named) to every
 * open day while leaving closed days untouched.
 */
export function parseHoursIntent(
  currentMessage: string,
  lastOwnerMessage: string | null | undefined,
  openDays: readonly HoursDayKey[],
  lastAssistantMessage?: string | null
): HoursIntentResult {
  const current = (currentMessage || "").trim();
  if (!current) return { kind: "none" };

  // An explicit note command never yields an hours proposal, even when a model calls
  // proposeStoreHours directly for one (bypassing the engine's own mightBeHoursEdit gate).
  if (isNoteCommand(current)) return { kind: "none" };

  if (CANCEL_RE.test(current)) return { kind: "cancel" };

  const direct = parseCompleteInstruction(current, openDays);
  if (direct) return direct;

  if (isPendingHoursClarification(lastOwnerMessage, lastAssistantMessage)) {
    const prior = (lastOwnerMessage || "").trim();
    if (BARE_CONFIRM_OR_DENY_RE.test(current)) {
      const fr = isFrenchBareReply(current);
      return {
        kind: "ask",
        question: fr
          ? 'Veuillez indiquer les heures d\'ouverture et de fermeture (par exemple, "9h à 17h") pour que je puisse mettre à jour ces horaires.'
          : 'Please share the opening and closing times (for example, "9am to 5pm") so I can update those hours.',
      };
    }
    const completed = resolvePendingHoursTimeFollowUp(current, prior, openDays);
    if (completed) return completed;
  }

  if (looksLikeBareFollowUp(current)) {
    // Only continue the hours flow when the OWNER's own prior message was itself attempting
    // an hours edit. Without that, a bare "yes"/"ok" is answering something else entirely
    // (e.g. confirming a revenue summary) and must never be hijacked into an hours question.
    // A prior that is itself a note command ("Remember that we close on Sundays") is never
    // used as hours context either.
    const prior = (lastOwnerMessage || "").trim();
    if (prior && !isNoteCommand(prior)) {
      const fromPrior = parseCompleteInstruction(prior, openDays);
      if (fromPrior) return fromPrior;
    }
    return { kind: "none" };
  }

  return { kind: "none" };
}

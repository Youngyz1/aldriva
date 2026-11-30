/**
 * lib/ai/organizer-knowledge-shared.ts
 *
 * Client-safe shared interfaces, constants, and validation for
 * Organizer AI Business Profile and Knowledge Notes.
 *
 * Safe for import in Client Components ("use client") and Server Components alike.
 * Contains ZERO server-only imports, database calls, or Node-specific dependencies.
 */

import { isNoteCommand, extractNoteCommandWords, isEmptyNoteClause } from "./note-command";

export interface BusinessProfile {
  id?: string;
  tenant_id: string;
  what_business_does: string;
  location: string;
  opening_hours: string;
  tone_of_voice: string;
  house_rules: string;
  contact_routing: string;
  created_at?: string;
  updated_at?: string;
  updated_by?: string | null;
}

export interface KnowledgeNote {
  id: string;
  tenant_id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
  created_by?: string | null;
  updated_by?: string | null;
}

export interface NoteValidationResult {
  valid: boolean;
  error?: string;
}

// ── Limits & Constants ──────────────────────────────────────────────────────

export const NOTE_TITLE_MAX_LENGTH = 100;
export const NOTE_BODY_MAX_LENGTH = 1500;
export const MAX_NOTES_PER_TENANT = 100;
export const CONTEXTUAL_NOTES_RETRIEVAL_LIMIT = 5;

/** Commit 15a: shared with lib/actions/organizer-ai.ts (which now imports this
 * instead of defining its own copy) and with the ask-first conversational-note
 * flow's confirm-time length re-check, so both read the exact same limit. */
export const MAX_OWNER_MESSAGE_LENGTH = 2000;

// ── Validation Patterns (Rejects PII, Credentials & Secrets) ─────────────────

// Email pattern
export const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

// Phone number pattern (international, local formatted, or 10+ contiguous digits)
export const PHONE_RE = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b|\b\+?[0-9]{10,15}\b/;

// Credit card number pattern (13-19 digits, optionally spaced or dashed)
export const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/;

// Secrets / API keys / private keys pattern
export const SECRET_RE = /\b(?:sk_live_[a-zA-Z0-9]+|sk_test_[a-zA-Z0-9]+|Bearer\s+[a-zA-Z0-9_\-\.]+|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|[a-f0-9]{32,64})\b/i;

const NOTE_SECRET_ERROR = "Knowledge notes cannot contain API keys, private credentials, or secrets.";
const NOTE_EMAIL_ERROR = "Knowledge notes cannot contain customer email addresses. Keep notes policy-focused.";
const NOTE_PHONE_ERROR = "Knowledge notes cannot contain customer phone numbers. Keep notes policy-focused.";
const NOTE_CARD_ERROR = "Knowledge notes cannot contain credit card numbers or financial account numbers.";

/** Content rules applied to both title and body. Single source of truth. Throws Error(message). */
function assertNoteTextIsSafe(text: string): void {
  if (SECRET_RE.test(text)) throw new Error(NOTE_SECRET_ERROR);
  if (EMAIL_RE.test(text)) throw new Error(NOTE_EMAIL_ERROR);
  if (PHONE_RE.test(text)) throw new Error(NOTE_PHONE_ERROR);
  if (CARD_RE.test(text)) throw new Error(NOTE_CARD_ERROR);
}

/** Single source of truth for the note title rules. Returns the trimmed title or throws Error(message). */
export function validateNoteTitle(value: unknown): string {
  const title = String(value ?? "").trim();
  if (!title) throw new Error("Note title is required.");
  if (title.length > NOTE_TITLE_MAX_LENGTH) {
    throw new Error(`Note title cannot exceed ${NOTE_TITLE_MAX_LENGTH} characters.`);
  }
  assertNoteTextIsSafe(title);
  return title;
}

/** Single source of truth for the note body rules. Returns the trimmed body or throws Error(message). */
export function validateNoteBody(value: unknown): string {
  const body = String(value ?? "").trim();
  if (!body) throw new Error("Note content is required.");
  if (body.length > NOTE_BODY_MAX_LENGTH) {
    throw new Error(`Note content cannot exceed ${NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.`);
  }
  assertNoteTextIsSafe(body);
  return body;
}

/** Thin wrapper kept for existing callers. Rules live in validateNoteTitle / validateNoteBody. */
export function validateKnowledgeNoteContent(title: string, body: string): NoteValidationResult {
  try {
    validateNoteTitle(title);
    validateNoteBody(body);
    return { valid: true };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : "Invalid knowledge note content." };
  }
}

// ── Live Business Settings (Onboarding & System Record Grounding) ─────────────

export interface LiveBusinessAddress {
  street?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  fullFormatted?: string;
}

export interface LiveBusinessContact {
  email?: string | null;
  phone?: string | null;
  website?: string | null;
}

export interface LiveBusinessSettings {
  name: string;
  type: string;
  address: LiveBusinessAddress;
  hours: Record<string, { open?: string; close?: string; closed?: boolean }> | string | null;
  timezone: string;
  currency: string;
  contact: LiveBusinessContact;
  offerings: string[];
}

/** Formats opening hours object or string into human-readable text */
export function formatHoursDisplay(
  hours: Record<string, unknown> | string | null | undefined
): string {
  if (!hours) return "Not on file";
  if (typeof hours === "string") return hours.trim() || "Not on file";
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const dayLabels: Record<string, string> = {
    mon: "Mon",
    tue: "Tue",
    wed: "Wed",
    thu: "Thu",
    fri: "Fri",
    sat: "Sat",
    sun: "Sun",
  };
  const parts: string[] = [];
  for (const day of days) {
    const entry = hours[day] as { open?: string; close?: string; closed?: boolean } | undefined;
    if (entry && !entry.closed && entry.open && entry.close) {
      parts.push(`${dayLabels[day]}: ${entry.open}–${entry.close}`);
    } else if (entry && entry.closed) {
      parts.push(`${dayLabels[day]}: Closed`);
    }
  }
  return parts.length > 0 ? parts.join(", ") : "Not on file";
}

// Commit 15c: French inquiry phrasing often omits "?" in casual writing
// ("quel est le prix du menu"). Checked at the lead, same role as the
// English inquiry regex below.
const FR_INQUIRY_LEAD_RE = /^(?:est-ce\s+que|qu'est-ce|quel(?:le)?|combien|pourquoi|comment)\b/i;

// Commit 15c: French yes/no inversion questions ("le parking est-il
// gratuit", "sont-ils fermés le dimanche") put the verb BEFORE the
// subject pronoun, hyphenated, and can appear anywhere in the message
// (not just at the lead) -- unanchored, unlike the lead-only checks
// above. Deliberately the narrow, exact set given (est/sont/a/ont/peut/
// peuvent/faut + il/elle/ils/elles/on) -- a euphonic "-t-" inversion
// ("a-t-il") is a different, unhandled shape, logged not fixed.
const FR_INVERSION_RE = /\b(?:est|sont|a|ont|peut|peuvent|faut)-(?:il|elle|ils|elles|on)\b/i;

/**
 * True when `text` reads as a question or inquiry on its own terms --
 * ends with "?", or opens with inquiry phrasing ("what is...", "do we...",
 * "quel est...", etc.), or contains a French inversion question anywhere.
 * Extracted from isQuestionOrNonInstruction (which additionally treats
 * any non-directive statement as a "non-instruction", a much broader
 * meaning not wanted by other callers) so the pure "is this literally a
 * question" check has a single definition, reused by
 * lib/ai/conversational-note.ts's ask-first detector (commit 15a) instead
 * of being re-implemented there.
 */
export function looksLikeQuestion(text: string): boolean {
  if (!text || typeof text !== "string") return true;
  const p = text.trim().toLowerCase();
  if (!p) return true;

  // Any message ending with a question mark is a question, even when it happens
  // to contain directive-like words (e.g. "do you remember that we close at 5?").
  if (p.endsWith("?")) return true;

  // Inquiry phrasing at the start is always a question, never an instruction.
  if (
    /^(?:so\s+no|is\s+there|are\s+there|do\s+we|does\s+the|what\s+is|what\s+are|how\s+do|how\s+does|can\s+you\s+(?:tell|check|show)|could\s+you|why\s+is|where\s+is|any\s+|have\s+we|has\s+the|did\s+we)\b/i.test(
      p
    )
  ) {
    return true;
  }

  if (FR_INQUIRY_LEAD_RE.test(p)) return true;
  if (FR_INVERSION_RE.test(p)) return true;

  return false;
}

/**
 * Distinguishes questions/inquiries from explicit instructions to save knowledge.
 * A question (e.g. "so no refund policy set up yet?", "what is our policy?") MUST NEVER trigger a note proposal.
 * Only explicit commands ("remember that...", "note that...", "save this policy: ...") may create a proposal.
 */
export function isQuestionOrNonInstruction(prompt: string): boolean {
  if (looksLikeQuestion(prompt)) return true;
  const p = (prompt || "").trim().toLowerCase();

  // A save/remember directive only counts when it opens the message, optionally
  // after a polite lead-in ("please", "can you"). A directive buried mid-sentence
  // is conversation, not an instruction to store anything.
  const directiveAtStart =
    /^(?:(?:please|can\s+you)[,:]?\s+)*(?:remember|note|save|record|store|add\s+(?:a\s+)?note|keep\s+in\s+mind)\b/i.test(
      p
    );

  if (directiveAtStart) return false;

  // The shared note-command classifier (lib/ai/note-command.ts) extends acceptance to
  // forms the narrower regex above does not cover -- lead-ins beyond please/can you
  // ("yes", "ok", "oui", "d'accord", ...), create/make/write, and French -- without
  // narrowing anything the regex above already accepts.
  return !isNoteCommand(prompt.trim());
}

/**
 * Extracts the note text from the owner's message: ONLY the clause that follows
 * an explicit save/remember directive, cut exactly as the owner typed it
 * (case preserved, multi-line preserved). The model's proposed body is ignored
 * entirely — it can never be stored, truncated, or rephrased into the note.
 *
 * Returns null when the message has no explicit directive or no substantive
 * clause after it (e.g. "Remember our policy" with nothing to save).
 */
export function extractOwnerWordsForNote(prompt: string): string | null {
  if (!prompt || typeof prompt !== "string") return null;
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) return null;

  // The shared note-command classifier (lib/ai/note-command.ts) recognizes a specific,
  // well-defined set of directive shapes (including French, and lead-ins beyond
  // please/can you). When it recognizes this message, its own extraction is the single
  // source of truth for where the directive ends -- checked FIRST, so a French "Note que
  // ..." is never partly consumed by the English-only regex below (which would otherwise
  // match a bare "note" and wrongly include "que" in the stored clause).
  if (isNoteCommand(cleanPrompt)) {
    return extractNoteCommandWords(cleanPrompt);
  }

  // Fallback: forms the shared classifier does not recognize but this narrower, older
  // regex does -- e.g. "Remember our cancellation policy: ..." (bare "remember" with no
  // "that", a shape the shared classifier deliberately excludes).
  const directiveMatch = cleanPrompt.match(
    /^(?:(?:please|can\s+you|could\s+you)[,:]?\s+)*(?:remember(?:\s+that)?(?:\s+(?:our|this|the|a)\s+(?:policy|note|rule|preference))?|note(?:\s+that)?(?:\s+(?:our|this|the|a)\s+(?:policy|note|rule|preference))?|save(?:\s+(?:this|our|a|the)\s+(?:policy|note|rule|preference))?|record(?:\s+that)?|store(?:\s+(?:this|our|that)\s+(?:policy|note|rule|preference))?|add\s+(?:a\s+)?note|keep\s+in\s+mind\s+that)\s*[:\-–—,]?\s*([\s\S]+)$/i
  );

  if (!directiveMatch || !directiveMatch[1]) return null;

  const clause = directiveMatch[1].trim();
  // A directive with no clause (e.g. "Remember our policy" / "Note that") must
  // not become a note containing only the directive's connector or noun. Same
  // guard as the shared classifier's own extraction (lib/ai/note-command.ts),
  // so "empty content" means the same thing in both extraction paths.
  if (isEmptyNoteClause(clause)) return null;

  return clause;
}

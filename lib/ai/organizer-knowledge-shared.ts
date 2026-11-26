/**
 * lib/ai/organizer-knowledge-shared.ts
 *
 * Client-safe shared interfaces, constants, and validation for
 * Organizer AI Business Profile and Knowledge Notes.
 *
 * Safe for import in Client Components ("use client") and Server Components alike.
 * Contains ZERO server-only imports, database calls, or Node-specific dependencies.
 */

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

// ── Validation Patterns (Rejects PII, Credentials & Secrets) ─────────────────

// Email pattern
export const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

// Phone number pattern (international, local formatted, or 10+ contiguous digits)
export const PHONE_RE = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b|\b\+?[0-9]{10,15}\b/;

// Credit card number pattern (13-19 digits, optionally spaced or dashed)
export const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/;

// Secrets / API keys / private keys pattern
export const SECRET_RE = /\b(?:sk_live_[a-zA-Z0-9]+|sk_test_[a-zA-Z0-9]+|Bearer\s+[a-zA-Z0-9_\-\.]+|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|[a-f0-9]{32,64})\b/i;

export function validateKnowledgeNoteContent(title: string, body: string): NoteValidationResult {
  const trimmedTitle = (title || "").trim();
  const trimmedBody = (body || "").trim();

  if (!trimmedTitle) {
    return { valid: false, error: "Note title is required." };
  }
  if (trimmedTitle.length > NOTE_TITLE_MAX_LENGTH) {
    return { valid: false, error: `Note title cannot exceed ${NOTE_TITLE_MAX_LENGTH} characters.` };
  }
  if (!trimmedBody) {
    return { valid: false, error: "Note content is required." };
  }
  if (trimmedBody.length > NOTE_BODY_MAX_LENGTH) {
    return { valid: false, error: `Note content cannot exceed ${NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.` };
  }

  // Check secrets
  if (SECRET_RE.test(trimmedTitle) || SECRET_RE.test(trimmedBody)) {
    return {
      valid: false,
      error: "Knowledge notes cannot contain API keys, private credentials, or secrets.",
    };
  }

  // Check email
  if (EMAIL_RE.test(trimmedTitle) || EMAIL_RE.test(trimmedBody)) {
    return {
      valid: false,
      error: "Knowledge notes cannot contain customer email addresses. Keep notes policy-focused.",
    };
  }

  // Check phone numbers
  if (PHONE_RE.test(trimmedTitle) || PHONE_RE.test(trimmedBody)) {
    return {
      valid: false,
      error: "Knowledge notes cannot contain customer phone numbers. Keep notes policy-focused.",
    };
  }

  // Check card-like numbers
  if (CARD_RE.test(trimmedTitle) || CARD_RE.test(trimmedBody)) {
    return {
      valid: false,
      error: "Knowledge notes cannot contain credit card numbers or financial account numbers.",
    };
  }

  return { valid: true };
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

/**
 * Distinguishes questions/inquiries from explicit instructions to save knowledge.
 * A question (e.g. "so no refund policy set up yet?", "what is our policy?") MUST NEVER trigger a note proposal.
 * Only explicit commands ("remember that...", "note that...", "save this policy: ...") may create a proposal.
 */
export function isQuestionOrNonInstruction(prompt: string): boolean {
  if (!prompt || typeof prompt !== "string") return true;
  const p = prompt.trim().toLowerCase();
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

  // A save/remember directive only counts when it opens the message, optionally
  // after a polite lead-in ("please", "can you"). A directive buried mid-sentence
  // is conversation, not an instruction to store anything.
  const directiveAtStart =
    /^(?:(?:please|can\s+you)[,:]?\s+)*(?:remember|note|save|record|store|add\s+(?:a\s+)?note|keep\s+in\s+mind)\b/i.test(
      p
    );

  return !directiveAtStart;
}

/**
 * Extracts or verifies that the proposed note text comes directly from the owner's words.
 * Only text cut verbatim from the owner's message may be stored; otherwise no proposal.
 * The word-overlap fallback is completely removed.
 */
export function extractOwnerWordsForNote(prompt: string, modelBody?: string): string | null {
  if (!prompt || typeof prompt !== "string") return null;
  const cleanPrompt = prompt.trim();
  const cleanBody = (modelBody || "").trim();

  // 1. If the model supplied body text:
  // It MUST be a verbatim substring of the owner's message.
  // Model-padded text or invented clauses are rejected fail-closed.
  if (cleanBody) {
    const idx = cleanPrompt.toLowerCase().indexOf(cleanBody.toLowerCase());
    if (idx !== -1) {
      // Cut verbatim from the owner's message preserving original casing/formatting
      return cleanPrompt.slice(idx, idx + cleanBody.length).trim();
    }
    return null;
  }

  // 2. If modelBody was omitted, extract the verbatim clause after the explicit directive
  const directiveMatch = cleanPrompt.match(
    /\b(?:remember\s+(?:that|our|this|the|a|to)?|remember:|note\s+(?:that|our|this|the|a)?|note:|save\s+(?:this|our|a|the)?\s*(?:policy|note)?|record\s+(?:that|our|this)?|store\s+(?:this|our|that)|add\s+(?:a\s+)?note|keep\s+in\s+mind\s+that)[:\s]+([\s\S]+)$/i
  );

  if (directiveMatch && directiveMatch[1]) {
    const rawClause = directiveMatch[1].trim().replace(/^["':\s]+|["'\s]+$/g, "");
    if (rawClause.length > 0) {
      const idx = cleanPrompt.indexOf(rawClause);
      if (idx !== -1) {
        return cleanPrompt.slice(idx, idx + rawClause.length).trim();
      }
      return rawClause;
    }
  }

  return null;
}

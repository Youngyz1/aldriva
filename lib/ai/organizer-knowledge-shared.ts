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

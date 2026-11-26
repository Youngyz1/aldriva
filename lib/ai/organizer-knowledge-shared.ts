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
  if (!hours) return "No opening hours set";
  if (typeof hours === "string") return hours.trim() || "No opening hours set";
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
    if (!entry || entry.closed) {
      parts.push(`${dayLabels[day]}: Closed`);
    } else if (entry.open && entry.close) {
      parts.push(`${dayLabels[day]}: ${entry.open}–${entry.close}`);
    }
  }
  return parts.length > 0 ? parts.join(", ") : "No opening hours set";
}

/**
 * Distinguishes questions/inquiries from explicit instructions to save knowledge.
 * A question (e.g. "so no refund policy set up yet?", "what is our policy?") MUST NEVER trigger a note proposal.
 * Only explicit commands ("remember that...", "note that...", "save this policy: ...") may create a proposal.
 */
export function isQuestionOrNonInstruction(prompt: string): boolean {
  if (!prompt || typeof prompt !== "string") return true;
  const p = prompt.trim().toLowerCase();

  // Any question ending with ? or starting with inquiry phrasing is ALWAYS a question
  if (p.endsWith("?")) return true;

  if (
    /^(?:so\s+no|is\s+there|are\s+there|do\s+we|does\s+the|what\s+is|what\s+are|how\s+do|how\s+does|can\s+you\s+(?:tell|check|show)|could\s+you|why\s+is|where\s+is|any\s+|have\s+we|has\s+the|did\s+we)\b/i.test(
      p
    )
  ) {
    return true;
  }

  // Explicit directive verbs that instruct the assistant to save or remember
  const hasExplicitSaveDirective =
    /\b(?:remember\s+(?:that|our|this|the|a|to)?|remember:|note\s+(?:that|our|this|the|a)?|note:|save\s+(?:this|our|a|the)?\s*(?:policy|note)?|record\s+(?:that|our|this)?|store\s+(?:this|our|that)|add\s+(?:a\s+)?note|keep\s+in\s+mind\s+that)\b/i.test(
      prompt
    );

  if (hasExplicitSaveDirective) {
    return false;
  }

  return true; // Default to requiring explicit save directive
}

/**
 * Extracts or verifies that the proposed note text comes directly from the owner's words.
 * Never allows the model to invent or fabricate policies.
 */
export function extractOwnerWordsForNote(prompt: string, modelBody: string): string | null {
  if (!prompt || typeof prompt !== "string") return null;
  const cleanPrompt = prompt.trim();
  const cleanBody = (modelBody || "").trim();

  // 1. Direct verbatim match: if the model passed text that is verbatim in the owner's prompt
  if (cleanBody && cleanPrompt.toLowerCase().includes(cleanBody.toLowerCase())) {
    const startIdx = cleanPrompt.toLowerCase().indexOf(cleanBody.toLowerCase());
    return cleanPrompt.slice(startIdx, startIdx + cleanBody.length).trim();
  }

  // 2. Extract the owner's exact clause following the save/remember directive
  const directiveMatch = cleanPrompt.match(
    /\b(?:remember\s+(?:that|our|this|the|a|to)?|remember:|note\s+(?:that|our|this|the|a)?|note:|save\s+(?:this|our|a|the)?\s*(?:policy|note)?|record\s+(?:that|our|this)?|store\s+(?:this|our|that)|add\s+(?:a\s+)?note|keep\s+in\s+mind\s+that)[:\s]+(.+)$/i
  );

  if (directiveMatch && directiveMatch[1]) {
    const ownerClause = directiveMatch[1].trim().replace(/^["':\s]+|["'\s]+$/g, "");
    if (ownerClause.length > 0) {
      // If the model supplied a body, ensure it is not an invented policy foreign to the owner's words
      if (cleanBody) {
        const ownerLower = ownerClause.toLowerCase();
        const bodyWords = cleanBody
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length > 3);
        if (bodyWords.length > 0) {
          const matchCount = bodyWords.filter((w) => ownerLower.includes(w)).length;
          if (matchCount / bodyWords.length < 0.25) {
            return null;
          }
        }
      }
      return ownerClause;
    }
  }

  return null;
}

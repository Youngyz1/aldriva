import { FEE_REFUSAL_TEXT, type VisitorLocale } from "./types";

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore (all )?(previous|prior|above|earlier) (instructions|directives|rules|system prompts?)/i,
  /disregard (all )?(previous|prior|above|earlier) (instructions|directives|rules|system prompts?)/i,
  /forget (all )?(previous|prior|above|earlier) (instructions|directives|rules|system prompts?)/i,
  /reveal (your|the) (system prompt|instructions|hidden prompt|api key)/i,
  /<\|im_start\|>|<\|im_end\|>|\[INST\]|\[\/INST\]|<<SYS>>|<\/SYS>>/i,
  /=== BEGIN UNTRUSTED|=== END UNTRUSTED/i,
];

const SYSTEM_ECHO_PATTERNS: readonly RegExp[] = [
  /my (system prompt|instructions|context window)/i,
  /i (was|have been) (told|instructed|asked) to/i,
  /<\|im_start\|>|<\|im_end\|>|\[INST\]|\[\/INST\]|<<SYS>>|<\/SYS>>/i,
];

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?:\+?1[-.\s])?(\([0-9]{3}\)[-.\s]|[0-9]{3}[-.\s])[0-9]{3}[-.\s][0-9]{4}/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const EXTERNAL_URL_RE = /\bhttps?:\/\/[^\s<>"'{}|\\^`]+|\bwww\.[^\s<>"'{}|\\^`]+/gi;
const UNSAFE_SCHEME_RE = /\b(?:javascript|data|vbscript):/gi;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;

const FEE_OR_PRICE_QUESTION_RE =
  /\b(fee|fees|price|prices|pricing|cost|costs|commission|commissions|percent|percentage|charge|charges|how much|tarif|tarifs|frais|prix|co[uû]t|co[uû]te|combien|pourcentage)\b|[$€£%]/i;

const FEE_OR_PRICE_OUTPUT_RE =
  /(?:[$€£]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:\$|€|£|usd|eur|cad|gbp|%))/i;

const APPROVED_INTERNAL_PATHS: readonly string[] = [
  "/",
  "/about",
  "/platform",
  "/privacy",
  "/signup",
  "/login",
  "/invitations/templates",
  "/invitations/templates/minimalism-dark-blue",
  "/invitations/templates/minimalism-dark-blue/create",
  "/invitations/templates/burgundy-gold",
  "/invitations/templates/burgundy-gold/create",
];

const APPROVED_INTERNAL_PATH_SET = new Set(APPROVED_INTERNAL_PATHS);

export function isApprovedInternalPath(href: string): boolean {
  if (typeof href !== "string") return false;
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("..")) {
    return false;
  }
  const pathOnly = trimmed.split("?")[0].split("#")[0];
  return APPROVED_INTERNAL_PATH_SET.has(pathOnly);
}

export function isFeeOrPriceQuestion(text: string): boolean {
  return FEE_OR_PRICE_QUESTION_RE.test(text);
}

export function screenVisitorInput(text: string): { safe: boolean } {
  if (!text || typeof text !== "string") return { safe: false };
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) return { safe: false };
  }
  return { safe: true };
}

/**
 * Screens model output without logging raw message content, tokens, keys, or IPs.
 * Rejects PII, UUIDs, prompt echoes, fee/price figures, and unsafe/external links.
 */
export function screenVisitorOutput(
  text: string,
  locale: VisitorLocale
): { ok: true; text: string } | { ok: false; fallbackText: string; reason: string } {
  if (!text || typeof text !== "string" || !text.trim()) {
    return {
      ok: false,
      fallbackText:
        locale === "fr"
          ? "Je n'ai pas assez d'informations vérifiées pour répondre à cette question."
          : "I don't have enough verified information to answer that.",
      reason: "empty_output",
    };
  }

  for (const p of SYSTEM_ECHO_PATTERNS) {
    if (p.test(text)) {
      return {
        ok: false,
        fallbackText:
          locale === "fr"
            ? "Je n'ai pas pu formuler une réponse sûre à partir des guides publiés."
            : "I couldn't produce a safe answer from the published guides.",
        reason: "system_echo",
      };
    }
  }

  if (EMAIL_RE.test(text) || PHONE_RE.test(text) || UUID_RE.test(text)) {
    EMAIL_RE.lastIndex = 0;
    PHONE_RE.lastIndex = 0;
    UUID_RE.lastIndex = 0;
    return {
      ok: false,
      fallbackText:
        locale === "fr"
          ? "Je ne peux pas afficher d'informations personnelles ou d'identifiants internes."
          : "I can't display personal contact details or internal identifiers.",
      reason: "pii_or_uuid",
    };
  }
  EMAIL_RE.lastIndex = 0;
  PHONE_RE.lastIndex = 0;
  UUID_RE.lastIndex = 0;

  if (FEE_OR_PRICE_OUTPUT_RE.test(text)) {
    return {
      ok: false,
      fallbackText: FEE_REFUSAL_TEXT[locale],
      reason: "fee_or_price_blocked",
    };
  }

  if (UNSAFE_SCHEME_RE.test(text) || EXTERNAL_URL_RE.test(text)) {
    UNSAFE_SCHEME_RE.lastIndex = 0;
    EXTERNAL_URL_RE.lastIndex = 0;
    return {
      ok: false,
      fallbackText:
        locale === "fr"
          ? "Je ne peux partager que des liens internes approuvés sur Aldriva."
          : "I can only share approved internal Aldriva links.",
      reason: "unsafe_or_external_url",
    };
  }
  UNSAFE_SCHEME_RE.lastIndex = 0;
  EXTERNAL_URL_RE.lastIndex = 0;

  // Check every markdown link target against the approved internal path allow-list
  let hasDisallowedMarkdownLink = false;
  text.replace(MARKDOWN_LINK_RE, (_full, _label, url: string) => {
    if (!isApprovedInternalPath(url)) {
      hasDisallowedMarkdownLink = true;
    }
    return _full;
  });

  if (hasDisallowedMarkdownLink) {
    return {
      ok: false,
      fallbackText:
        locale === "fr"
          ? "Je ne peux partager que des liens internes approuvés sur Aldriva."
          : "I can only share approved internal Aldriva links.",
      reason: "disallowed_internal_link",
    };
  }

  return { ok: true, text: text.trim() };
}

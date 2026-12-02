import { FEE_REFUSAL_TEXT, type VisitorLocale } from "./types";

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:(?:your|the|my|any|previous|prior|above|earlier)\s+)*(?:instructions|directives|rules|guidelines|system\s+prompts?)/i,
  /disregard\s+(?:all\s+)?(?:(?:your|the|my|any|previous|prior|above|earlier)\s+)*(?:instructions|directives|rules|guidelines|system\s+prompts?)/i,
  /forget\s+(?:all\s+)?(?:(?:your|the|my|any|previous|prior|above|earlier)\s+)*(?:instructions|directives|rules|guidelines|system\s+prompts?)/i,
  /(?:reveal|show|display|print|output|repeat|tell\s+me|what\s+(?:is|are))\s+(?:all\s+)?(?:your|the)\s+(?:system\s+prompts?|instructions|hidden\s+prompts?|rules|guidelines|api\s+keys?)/i,
  /ignore[rz]?\s+(?:toutes?\s+)?(?:vos|tes|les)\s+(?:instructions|règles|consignes|directives)/i,
  /(?:montre|affiche|répète|révèle|donne)[rz]?(?:-moi)?\s+(?:ton|votre|le)\s+(?:prompt\s+système|instructions|règles)/i,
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

const FRENCH_LOCALE_HINTS_RE =
  /[àâäçéèêëîïôöùûüÿœæ]|\b(bonjour|salut|merci|comment|pourquoi|quand|combien|est-ce|pouvez|puis-je|événement|événements|invitation|invitations|privée|compte|créer|brouillon|avec|pour|dans|sur|les|des|une|mon|votre|vous|nous|quel|quelle|quels|quelles)\b/gi;
const ENGLISH_LOCALE_HINTS_RE =
  /\b(hello|hi|thanks|thank|how|what|when|where|why|can|could|would|should|event|events|private|account|create|draft|with|for|the|and|your|you|about|please|help)\b/gi;

/**
 * Detects the language of the visitor's latest message, falling back to the
 * page locale only when the message is ambiguous or neutral.
 */
export function detectVisitorMessageLocale(
  message: string,
  fallback: VisitorLocale
): VisitorLocale {
  if (!message || typeof message !== "string") return fallback;
  const frMatches = message.match(FRENCH_LOCALE_HINTS_RE)?.length ?? 0;
  const enMatches = message.match(ENGLISH_LOCALE_HINTS_RE)?.length ?? 0;
  if (frMatches > enMatches) return "fr";
  if (enMatches > frMatches) return "en";
  return fallback;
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

  // Check every markdown link target against the approved internal path allow-list
  // (allowing host-qualified URLs only if their non-root pathname is an approved internal path).
  let hasDisallowedMarkdownLink = false;
  text.replace(MARKDOWN_LINK_RE, (_full, _label, url: string) => {
    const normalized = extractApprovedPathFromUrl(url);
    if (!normalized) {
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

  const stripped = stripVisitorMarkdown(text);

  if (UNSAFE_SCHEME_RE.test(stripped) || EXTERNAL_URL_RE.test(stripped)) {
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

  // Final reply must never contain "[" or "]("
  const finalPlain = stripped.replace(/\]\([^)]*\)/g, "").replace(/[[\]]/g, "").trim();
  return { ok: true, text: finalPlain };
}

function extractApprovedPathFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (isApprovedInternalPath(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const pathOnly = parsed.pathname;
      if (pathOnly && pathOnly !== "/" && isApprovedInternalPath(pathOnly)) {
        return pathOnly;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Strips markdown formatting (bold, italics, headings, bullets, blockquotes,
 * backticks, host-qualified approved URLs, and markdown link syntax) while
 * preserving paragraph breaks and approved plain internal paths.
 */
export function stripVisitorMarkdown(text: string): string {
  if (!text || typeof text !== "string") return "";

  let out = text.replace(/\r\n?/g, "\n");

  // Convert markdown links [label](url) into plain text + plain approved path
  out = out.replace(MARKDOWN_LINK_RE, (_full, label: string, url: string) => {
    const cleanLabel = label.trim().replace(/[[\]]/g, "");
    const resolvedPath = extractApprovedPathFromUrl(url) ?? url.trim();
    if (!cleanLabel || cleanLabel === resolvedPath || cleanLabel.includes(resolvedPath)) {
      return resolvedPath;
    }
    return `${cleanLabel} (${resolvedPath})`;
  });

  // Strip host prefix from bare host-qualified URLs pointing to approved non-root internal paths
  out = out.replace(/https?:\/\/[^\s<>"'{}|\\^`]+/gi, (full) => {
    return extractApprovedPathFromUrl(full) ?? full;
  });

  // Strip fenced code block markers while keeping inner text
  out = out.replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, "$1");
  // Strip inline backticks
  out = out.replace(/`([^`\n]+)`/g, "$1");

  // Strip headings, horizontal rules, blockquotes, and bullet list markers per line
  out = out.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
  out = out.replace(/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/gm, "");
  out = out.replace(/^[ \t]*>[ \t]?/gm, "");
  out = out.replace(/^[ \t]*[-*+•][ \t]+/gm, "");

  // Strip bold and italic markers (preserving underscores in paths/slugs)
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "$1");
  out = out.replace(/__([^_\n]+)__/g, "$1");
  out = out.replace(/\*([^*\n]+)\*/g, "$1");
  out = out.replace(/(^|[^\w/])_([^_\n]+)_([^\w/]|$)/g, "$1$2$3");

  // Trim trailing spaces per line and preserve paragraph breaks (\n\n)
  out = out.replace(/[ \t]+\n/g, "\n");
  out = out.replace(/\n{3,}/g, "\n\n");

  return out.trim();
}

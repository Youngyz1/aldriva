import {
  emptyBuilderDraft,
  type InvitationLocalDraftPayload,
} from "@/lib/invitation-local-draft";
import { isApprovedInternalPath } from "./guards";
import type { VisitorLocale } from "./types";

export interface VisitorDraftSummary {
  title: string;
  templateId: string;
  templateName: string;
  eventDate: string | null;
  venue: string | null;
  city: string | null;
}

/**
 * Builds the exact InvitationLocalDraftPayload shape used by the manual
 * template flow — zero owner/organizer/status/visibility fields.
 */
export function buildVisitorLocalDraftPayload(
  summary: VisitorDraftSummary,
  locale: VisitorLocale
): InvitationLocalDraftPayload {
  const baseDraft = emptyBuilderDraft(summary.templateId, locale);
  return {
    templateId: summary.templateId,
    title: summary.title.trim(),
    eventDate: summary.eventDate ?? null,
    venue: summary.venue ?? null,
    address: null,
    city: summary.city ?? null,
    builderDraft: {
      ...baseDraft,
      template_id: summary.templateId,
      locale,
      page_status: "draft",
      display_title: summary.title.trim(),
      venue_name: summary.venue ?? null,
    },
    images: {},
  };
}

/** Fixed internal promote path built by widget code — never model-supplied. */
export function buildVisitorDraftPromotePath(
  draftId: string,
  templateId: string
): string {
  return `/invitations/promote?draftId=${encodeURIComponent(draftId)}&template=${encodeURIComponent(templateId)}`;
}

/** Fixed internal signup redirect path for signed-out visitors. */
export function buildVisitorDraftSignupPath(
  draftId: string,
  templateId: string
): string {
  const promotePath = buildVisitorDraftPromotePath(draftId, templateId);
  return `/signup?redirect=${encodeURIComponent(promotePath)}`;
}

export const VISITOR_CHAT_MAX_MESSAGE_LENGTH = 500;
export const VISITOR_CHAT_MAX_HISTORY_TURNS = 10;
export const VISITOR_CHAT_MAX_HISTORY_ITEM_LENGTH = 800;

export interface VisitorUiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  proof?: string;
}

export type TextSegment =
  | { type: "text"; value: string }
  | { type: "link"; label: string; href: string };

export const ALLOWED_PUBLIC_SECTION_PATTERNS: readonly RegExp[] = [
  /^\/$/,
  /^\/about(?:\/|$)/,
  /^\/platform(?:\/|$)/,
  /^\/privacy(?:\/|$)/,
  /^\/terms(?:\/|$)/,
  /^\/cookies(?:\/|$)/,
  /^\/login(?:\/|$)/,
  /^\/signup(?:\/|$)/,
  /^\/invitations\/templates(?:\/|$)/,
  /^\/invitations\/promote(?:\/|$)/,
  /^\/templates(?:\/|$)/,
  /^\/events$/,
  /^\/events\/search(?:\/|$)/,
  /^\/events\/city(?:\/|$)/,
  /^\/events\/(?!my-tickets(?:\/|$)|team(?:\/|$))[^/]+$/,
  /^\/fundraisers$/,
  /^\/fundraisers\/(?:browse-all|close-to-target|just-launched|needs-momentum|search|trending)(?:\/|$)/,
  /^\/fundraisers\/[^/]+$/,
  /^\/articles(?:\/|$)/,
  /^\/businesses(?:\/|$)/,
  /^\/organizers(?:\/|$)/,
  /^\/organizations(?:\/|$)/,
  /^\/org(?:\/|$)/,
  /^\/products$/,
  /^\/products\/(?!library(?:\/|$)|order-confirmation(?:\/|$))[^/]+$/,
  /^\/search(?:\/|$)/,
  /^\/reviews(?:\/|$)/,
  /^\/sponsors(?:\/|$)/,
  /^\/things-to-do(?:\/|$)/,
];

/**
 * Allows the floating Visitor Assistant button only on an explicit allow-list
 * of public sections (after stripping an optional /en or /fr locale prefix).
 */
export function isVisitorAssistantEligiblePath(pathname: string | null | undefined): boolean {
  if (!pathname || typeof pathname !== "string") return false;
  const withoutLocale = pathname.replace(/^\/(?:en|fr)(?=\/|$)/, "") || "/";
  return ALLOWED_PUBLIC_SECTION_PATTERNS.some((re) => re.test(withoutLocale));
}

/**
 * Splits plain text into safe text and approved internal link segments.
 * Any unapproved path or external URL stays plain text (never rendered as <a>).
 */
export function parseVisitorMessageSegments(text: string): TextSegment[] {
  if (!text) return [];
  const tokenRe = /\[([^\]]+)\]\((\/[^\s)]+)\)|(?<![a-zA-Z0-9])(\/[a-z0-9/_-]+(?:\?[a-zA-Z0-9_=&%-]+)?)/g;
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, idx) });
    }
    const label = match[1] ?? match[3];
    const href = match[2] ?? match[3];
    if (href && isApprovedInternalPath(href)) {
      segments.push({ type: "link", label, href });
    } else {
      segments.push({ type: "text", value: match[0] });
    }
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

export function buildVisitorChatPayload(params: {
  message: string;
  locale: VisitorLocale;
  history: readonly VisitorUiMessage[];
  hasActiveSession: boolean;
  turnstileToken: string | null;
}) {
  const signedTurns = params.history
    .filter((m) => m.role === "user" || (m.role === "assistant" && typeof m.proof === "string" && m.proof.length > 0))
    .slice(-VISITOR_CHAT_MAX_HISTORY_TURNS)
    .map((m) => {
      const content = m.text.trim().slice(0, VISITOR_CHAT_MAX_HISTORY_ITEM_LENGTH);
      if (m.role === "assistant" && m.proof) {
        return { role: "assistant" as const, content, proof: m.proof };
      }
      return { role: "user" as const, content };
    })
    .filter((m) => m.content.length > 0);

  const payload: {
    message: string;
    locale: VisitorLocale;
    history?: Array<
      | { role: "user"; content: string }
      | { role: "assistant"; content: string; proof: string }
    >;
    turnstileToken?: string;
  } = {
    message: params.message.trim().slice(0, VISITOR_CHAT_MAX_MESSAGE_LENGTH),
    locale: params.locale,
  };

  if (signedTurns.length > 0) {
    payload.history = signedTurns;
  }
  if (!params.hasActiveSession && params.turnstileToken) {
    payload.turnstileToken = params.turnstileToken;
  }
  return payload;
}

export function mapVisitorAssistantError(
  kind: number | "network" | "timeout" | "model_quota",
  locale: VisitorLocale
): string {
  const fr = locale === "fr";
  switch (kind) {
    case "model_quota":
      return fr
        ? "L'assistant est actuellement à pleine capacité. Veuillez réessayer dans quelques minutes."
        : "The assistant is currently at capacity. Please try again in a few minutes.";
    case 400:
      return fr
        ? "Votre message est vide ou trop long (500 caractères maximum)."
        : "Your message is empty or too long (500 characters max).";
    case 403:
      return fr
        ? "La vérification de sécurité a expiré. Veuillez la compléter de nouveau et réessayer."
        : "Security verification expired or failed. Please complete verification again and retry.";
    case 413:
      return fr
        ? "La requête est trop volumineuse. Raccourcissez votre message et réessayez."
        : "The request is too large. Please shorten your message and try again.";
    case 415:
      return fr
        ? "Format de requête non pris en charge."
        : "Unsupported request format.";
    case 429:
      return fr
        ? "Trop de messages envoyés pour le moment. Veuillez patienter avant de réessayer."
        : "Too many messages right now. Please wait a moment before trying again.";
    case 503:
      return fr
        ? "L'assistant public est temporairement indisponible. Veuillez réessayer plus tard."
        : "The public assistant is temporarily unavailable. Please try again later.";
    case "timeout":
      return fr
        ? "La réponse a pris trop de temps. Veuillez réessayer."
        : "The request timed out. Please try again.";
    case "network":
    default:
      return fr
        ? "Erreur réseau. Vérifiez votre connexion et réessayez."
        : "Network error. Please check your connection and try again.";
  }
}

/**
 * Maps Cloudflare Turnstile widget error codes to friendly EN/FR copy
 * without ever exposing raw error codes to visitors.
 */
export function mapTurnstileErrorCode(
  errorCode: string | number | undefined,
  locale: VisitorLocale
): string {
  const fr = locale === "fr";
  const code = errorCode !== undefined && errorCode !== null ? String(errorCode).trim() : "";

  if (code === "110100" || code === "110110" || code === "110200") {
    return fr
      ? "La vérification de sécurité n'est pas disponible sur cette adresse pour le moment."
      : "Security verification is unavailable on this address right now.";
  }
  if (code === "200100") {
    return fr
      ? "L'horloge de votre appareil semble décalée. Vérifiez la date et l'heure puis réessayez."
      : "Your device clock appears out of sync. Please check your time settings and retry.";
  }
  if (code.startsWith("600")) {
    return fr
      ? "La vérification a pris trop de temps. Veuillez réessayayer."
      : "Security verification timed out. Please try again.";
  }
  if (code.startsWith("300")) {
    return fr
      ? "La vérification automatique n'a pas abouti. Veuillez réessayayer."
      : "Automated security verification did not complete. Please retry.";
  }

  return fr
    ? "La vérification de sécurité a échoué. Veuillez réessayer ci-dessous."
    : "Security verification failed. Please retry below.";
}

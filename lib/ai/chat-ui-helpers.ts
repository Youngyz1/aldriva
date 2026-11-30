/**
 * lib/ai/chat-ui-helpers.ts
 *
 * Commit 18b: Pure UI helpers and EN/FR strings for the full-screen
 * Organizer AI Chat.
 */

import type { ChipLocale } from "./suggestion-chips";
import { resolveChipLocale } from "./suggestion-chips";

export interface ChatUiStrings {
  assistantTitle: string;
  backLabel: string;
  settingsLabel: string;
  workingLabel: string;
  stopLabel: string;
  stoppedNotice: string;
  lateProposalTitle: string;
  composerPlaceholder: string;
  sendLabel: string;
  pendingProposalsBanner: string;
  genericError: string;
  networkErrorPrefix: string;
  speechPrivacyNote: string;
}

export const CHAT_UI: Record<ChipLocale, ChatUiStrings> = {
  en: {
    assistantTitle: "Assistant",
    backLabel: "Back to organization",
    settingsLabel: "AI settings",
    workingLabel: "Working on it...",
    stopLabel: "Stop",
    stoppedNotice: "Stopped. Changes already made are not undone.",
    lateProposalTitle: "A proposal arrived from your stopped request:",
    composerPlaceholder: "Ask your assistant anything",
    sendLabel: "Send message",
    pendingProposalsBanner: "pending proposal(s) await your review.",
    genericError: "Something went wrong while processing your request. Please try again.",
    networkErrorPrefix: "Error:",
    speechPrivacyNote: "Your browser's speech service transcribes what you say.",
  },
  fr: {
    assistantTitle: "Assistant",
    backLabel: "Retour à l’organisation",
    settingsLabel: "Paramètres IA",
    workingLabel: "En cours...",
    stopLabel: "Arrêter",
    stoppedNotice: "Arrêté. Les modifications déjà effectuées ne sont pas annulées.",
    lateProposalTitle: "Une proposition est arrivée pour votre demande arrêtée :",
    composerPlaceholder: "Posez une question à l'assistant",
    sendLabel: "Envoyer le message",
    pendingProposalsBanner: "proposition(s) en attente de validation.",
    genericError: "Une erreur est survenue lors du traitement de votre demande. Veuillez réessayer.",
    networkErrorPrefix: "Erreur :",
    speechPrivacyNote: "Le service vocal de votre navigateur transcrit ce que vous dites.",
  },
};

export function extractFirstName(displayName?: string | null): string | null {
  if (!displayName) return null;
  const trimmed = displayName.trim();
  if (!trimmed || trimmed.toLowerCase() === "user") return null;
  const first = trimmed.split(/\s+/)[0];
  return first || null;
}

export function formatGreeting(
  firstName?: string | null,
  locale?: string | null
): string {
  const loc = resolveChipLocale(locale);
  const cleanName = extractFirstName(firstName);
  if (loc === "fr") {
    return cleanName
      ? `Bonjour ${cleanName}, que faisons-nous aujourd’hui ?`
      : "Bonjour, que faisons-nous aujourd’hui ?";
  }
  return cleanName
    ? `Hi ${cleanName}, what shall we do today?`
    : "Hi, what shall we do today?";
}

export interface LateStopInput<TProposal = unknown> {
  isStaleRequest: boolean;
  res: {
    ok?: boolean;
    text?: string;
    error?: string;
    conversationId?: string;
    proposal?: TProposal | null;
    additionalProposals?: TProposal[] | null;
  };
}

export interface LateStopDecision<TProposal = unknown> {
  conversationIdToKeep?: string;
  ignoreReply: boolean;
  lateProposalOnly: boolean;
  proposal: TProposal | null;
  additionalProposals: TProposal[] | null;
}

/**
 * Resolves a response that arrives after the user may have clicked Stop.
 * - Always preserves `conversationId` if returned.
 * - If the request was NOT stopped (`!isStaleRequest`), processes normally.
 * - If the request WAS stopped (`isStaleRequest`), ignores the text reply UNLESS
 *   the reply carries a proposal or additionalProposals, in which case those
 *   proposal cards are still surfaced so the owner can confirm or dismiss them.
 */
export function resolveChatResultOnStop<TProposal = unknown>({
  isStaleRequest,
  res,
}: LateStopInput<TProposal>): LateStopDecision<TProposal> {
  const conversationIdToKeep = res.conversationId || undefined;
  const hasProposal = Boolean(res.proposal);
  const hasAdditional =
    Array.isArray(res.additionalProposals) && res.additionalProposals.length > 0;

  if (!isStaleRequest) {
    return {
      conversationIdToKeep,
      ignoreReply: false,
      lateProposalOnly: false,
      proposal: res.proposal ?? null,
      additionalProposals: hasAdditional ? res.additionalProposals! : null,
    };
  }

  if (res.ok && (hasProposal || hasAdditional)) {
    return {
      conversationIdToKeep,
      ignoreReply: false,
      lateProposalOnly: true,
      proposal: res.proposal ?? null,
      additionalProposals: hasAdditional ? res.additionalProposals! : null,
    };
  }

  return {
    conversationIdToKeep,
    ignoreReply: true,
    lateProposalOnly: false,
    proposal: null,
    additionalProposals: null,
  };
}

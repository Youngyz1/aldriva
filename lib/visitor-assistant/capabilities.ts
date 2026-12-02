import type { VisitorLocale } from "./types";

export interface VisitorCapabilityCopy {
  subtitle: string;
  greeting: string;
  scopeRefusal: string;
  noGuideFound: string;
}

/**
 * Legacy constant kept for backward compatibility; runtime gating reads
 * isVisitorDraftHandoffEnabled() on the server and passes it via /status.
 */
export const VISITOR_DRAFT_CREATION_IN_CHAT_ENABLED = false;

/**
 * Fail-closed server-side feature flag for Visitor Assistant draft handoff.
 * Returns true ONLY when VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED is exactly "true".
 */
export function isVisitorDraftHandoffEnabled(): boolean {
  return process.env.VISITOR_ASSISTANT_DRAFT_HANDOFF_ENABLED?.trim() === "true";
}

export const VISITOR_ASSISTANT_SYSTEM_CAPABILITY_RULE =
  "You answer questions from published guides and point visitors to /invitations/templates to start a private invitation. Draft creation and saving in chat is not available yet — never claim you can create or save a draft here.";

export function getVisitorAssistantSystemCapabilityRule(
  draftHandoffEnabled: boolean
): string {
  if (draftHandoffEnabled) {
    return [
      "You answer questions from published guides AND can help visitors prepare a private invitation event draft (invitation_event).",
      "When a visitor wants to create a private invitation, call get_creatable_entry('invitation_event') to get the live published templates, then ask for templateId, title, eventDate (optional), venue (optional), and city (optional) in a natural order — one or two questions at a time.",
      "Once collected, call validate_invitation_draft. If valid, tell the visitor to review the summary card below and click Continue to save their private draft after signup or login. Never claim a draft is already saved to the database or published.",
    ].join(" ");
  }
  return VISITOR_ASSISTANT_SYSTEM_CAPABILITY_RULE;
}

export function getVisitorAssistantCapabilityCopy(
  locale: VisitorLocale,
  draftHandoffEnabled = false
): VisitorCapabilityCopy {
  if (locale === "fr") {
    return {
      subtitle: draftHandoffEnabled
        ? "Guides publiés et préparation d'invitation privée"
        : "Réponses basées sur les guides publiés d'Aldriva",
      greeting: draftHandoffEnabled
        ? "Posez vos questions sur Aldriva à partir de nos guides publiés, ou indiquez-moi les détails de votre événement pour préparer un brouillon d'invitation privée."
        : "Posez vos questions sur Aldriva à partir de nos guides publiés, ou commencez sur /invitations/templates pour créer une invitation privée.",
      scopeRefusal: draftHandoffEnabled
        ? "Je ne peux répondre qu'aux questions sur Aldriva à partir de nos guides publiés et vous aider à préparer un brouillon d'invitation privée."
        : "Je ne peux répondre qu'aux questions sur Aldriva à partir de nos guides publiés et vous orienter vers /invitations/templates pour créer une invitation privée.",
      noGuideFound:
        "Je n'ai trouvé aucun guide publié qui réponde à cette question. Vous pouvez consulter /about ou /platform pour en savoir plus sur Aldriva.",
    };
  }

  return {
    subtitle: draftHandoffEnabled
      ? "Published guides & private invitation draft prep"
      : "Answers from published Aldriva guides",
    greeting: draftHandoffEnabled
      ? "Ask questions about Aldriva from our published guides, or tell me your event details to prepare a private invitation draft."
      : "Ask questions about Aldriva from our published guides, or go to /invitations/templates to start a private invitation.",
    scopeRefusal: draftHandoffEnabled
      ? "I can only answer questions about Aldriva from our published guides and help you prepare a private invitation draft."
      : "I can only answer questions about Aldriva from our published guides and point you to /invitations/templates to start a private invitation.",
    noGuideFound:
      "I could not find a published guide that answers that. You can explore /about or /platform to learn more about Aldriva.",
  };
}

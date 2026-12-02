import type { VisitorLocale } from "./types";

export interface VisitorCapabilityCopy {
  subtitle: string;
  greeting: string;
  scopeRefusal: string;
  noGuideFound: string;
}

/**
 * Single source of truth for what the Visitor Assistant can do right now.
 * Update here when interactive draft creation ships.
 */
export const VISITOR_DRAFT_CREATION_IN_CHAT_ENABLED = false;

export const VISITOR_ASSISTANT_SYSTEM_CAPABILITY_RULE =
  "You answer questions from published guides and point visitors to /invitations/templates to start a private invitation. Draft creation and saving in chat is not available yet — never claim you can create or save a draft here.";

export function getVisitorAssistantCapabilityCopy(
  locale: VisitorLocale
): VisitorCapabilityCopy {
  if (locale === "fr") {
    return {
      subtitle: "Réponses basées sur les guides publiés d'Aldriva",
      greeting:
        "Posez vos questions sur Aldriva à partir de nos guides publiés, ou commencez sur /invitations/templates pour créer une invitation privée.",
      scopeRefusal:
        "Je ne peux répondre qu'aux questions sur Aldriva à partir de nos guides publiés et vous orienter vers /invitations/templates pour créer une invitation privée.",
      noGuideFound:
        "Je n'ai trouvé aucun guide publié qui réponde à cette question. Vous pouvez consulter /about ou /platform pour en savoir plus sur Aldriva.",
    };
  }

  return {
    subtitle: "Answers from published Aldriva guides",
    greeting:
      "Ask questions about Aldriva from our published guides, or go to /invitations/templates to start a private invitation.",
    scopeRefusal:
      "I can only answer questions about Aldriva from our published guides and point you to /invitations/templates to start a private invitation.",
    noGuideFound:
      "I could not find a published guide that answers that. You can explore /about or /platform to learn more about Aldriva.",
  };
}

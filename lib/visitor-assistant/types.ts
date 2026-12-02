export type VisitorEntryMode = "guided" | "link" | "unavailable";

export type VisitorLocale = "en" | "fr";

export type VisitorPrerequisite =
  | "auth"
  | "organizer"
  | "business"
  | "event"
  | "invitation_event";

export interface LocalizedText {
  en: string;
  fr: string;
}

export interface VisitorQuestionOption {
  value: string;
  label: LocalizedText;
}

export interface VisitorQuestion {
  field: string;
  prompt: LocalizedText;
  required: boolean;
  type: "text" | "date" | "select";
  maxLength?: number;
  options?: readonly VisitorQuestionOption[];
}

export type VisitorValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: Record<string, string> };

export interface VisitorCreatableEntry<TInput = object> {
  id: string;
  inventoryRef: string;
  mode: VisitorEntryMode;
  title: LocalizedText;
  summary: LocalizedText;
  prerequisites: readonly VisitorPrerequisite[];
  targetHref?: string;
  unavailableReason?: LocalizedText;
  questions?: readonly VisitorQuestion[];
  validate?: (input: unknown) => VisitorValidationResult<TInput>;
}

export const FEE_REFUSAL_TEXT: LocalizedText = {
  en: "I can't confirm fees or prices in this chat yet. Please check with the Aldriva team before relying on any amount.",
  fr: "Je ne peux pas encore confirmer les frais ou les prix dans cette conversation. Veuillez vérifier auprès de l'équipe Aldriva avant de vous fier à un montant.",
};

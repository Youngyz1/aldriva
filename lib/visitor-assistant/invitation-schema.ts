import { INVITATION_DRAFT_TITLE } from "@/lib/invitation-events";
import {
  INVITATION_TEMPLATE_REGISTRY,
  type InvitationTemplateDefinition,
} from "@/lib/invitation-template-registry";
import type { VisitorQuestion, VisitorValidationResult } from "./types";

/**
 * Matches lib/actions/invitation-events.ts limits (MAX_TITLE=140, MAX_VENUE=200, MAX_CITY=120)
 * without modifying any existing creation action.
 */
export const INVITATION_MAX_TITLE = 140;
export const INVITATION_MAX_VENUE = 200;
export const INVITATION_MAX_CITY = 120;

const ALLOWED_INVITATION_FIELDS = new Set([
  "title",
  "templateId",
  "eventDate",
  "venue",
  "city",
]);

const FORBIDDEN_PRIVILEGED_FIELDS = new Set([
  "user",
  "user_id",
  "userId",
  "owner",
  "owner_id",
  "ownerId",
  "organizer",
  "organizer_id",
  "organizerId",
  "status",
  "visibility",
  "kind",
]);

export interface InvitationGuidedInput {
  title: string;
  templateId: string;
  eventDate: string | null;
  venue: string | null;
  city: string | null;
}

function getPublishedInvitationTemplates(): InvitationTemplateDefinition[] {
  return Object.values(INVITATION_TEMPLATE_REGISTRY).filter(
    (tpl) => tpl.publicationStatus === "published"
  );
}

export const INVITATION_GUIDED_QUESTIONS: readonly VisitorQuestion[] = [
  {
    field: "title",
    prompt: {
      en: "What is the title of your private invitation event?",
      fr: "Quel est le titre de votre événement sur invitation privée ?",
    },
    required: true,
    type: "text",
    maxLength: INVITATION_MAX_TITLE,
  },
  {
    field: "templateId",
    prompt: {
      en: "Which invitation template would you like to start with?",
      fr: "Avec quel modèle d'invitation souhaitez-vous commencer ?",
    },
    required: true,
    type: "select",
    options: getPublishedInvitationTemplates().map((tpl) => ({
      value: tpl.id,
      label: { en: tpl.name, fr: tpl.name },
    })),
  },
  {
    field: "eventDate",
    prompt: {
      en: "When is the event taking place? (optional, YYYY-MM-DD or ISO date)",
      fr: "Quand l'événement a-t-il lieu ? (facultatif, AAAA-MM-JJ ou date ISO)",
    },
    required: false,
    type: "date",
  },
  {
    field: "venue",
    prompt: {
      en: "What is the venue name? (optional)",
      fr: "Quel est le nom du lieu ? (facultatif)",
    },
    required: false,
    type: "text",
    maxLength: INVITATION_MAX_VENUE,
  },
  {
    field: "city",
    prompt: {
      en: "Which city is the event in? (optional)",
      fr: "Dans quelle ville l'événement se déroule-t-il ? (facultatif)",
    },
    required: false,
    type: "text",
    maxLength: INVITATION_MAX_CITY,
  },
];

export function validateInvitationDraftInput(
  raw: unknown
): VisitorValidationResult<InvitationGuidedInput> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: { _form: "Input must be a plain object." } };
  }

  const record = raw as Record<string, unknown>;
  const errors: Record<string, string> = {};

  for (const key of Object.keys(record)) {
    if (FORBIDDEN_PRIVILEGED_FIELDS.has(key) || !ALLOWED_INVITATION_FIELDS.has(key)) {
      errors[key] = `Field "${key}" is not allowed.`;
    }
  }

  // Title: required, non-empty, not placeholder, <= 140 chars
  if (typeof record.title !== "string") {
    errors.title = "Give your invitation a real title.";
  } else {
    const trimmedTitle = record.title.trim();
    if (!trimmedTitle || trimmedTitle === INVITATION_DRAFT_TITLE) {
      errors.title = "Give your invitation a real title.";
    } else if (trimmedTitle.length > INVITATION_MAX_TITLE) {
      errors.title = "Title is too long.";
    }
  }

  // Template ID: required, must match a published template in INVITATION_TEMPLATE_REGISTRY
  const publishedTemplates = new Set(getPublishedInvitationTemplates().map((t) => t.id));
  if (typeof record.templateId !== "string" || !publishedTemplates.has(record.templateId)) {
    errors.templateId = "Select a valid published invitation template.";
  }

  // Event Date: optional/nullable, must parse cleanly if provided
  let normalizedDate: string | null = null;
  if (record.eventDate !== undefined && record.eventDate !== null && record.eventDate !== "") {
    if (typeof record.eventDate !== "string") {
      errors.eventDate = "Invalid date.";
    } else {
      const parsed = new Date(record.eventDate);
      if (Number.isNaN(parsed.getTime())) {
        errors.eventDate = "Invalid date.";
      } else {
        normalizedDate = parsed.toISOString();
      }
    }
  }

  // Venue: optional/nullable, <= 200 chars
  let normalizedVenue: string | null = null;
  if (record.venue !== undefined && record.venue !== null) {
    if (typeof record.venue !== "string") {
      errors.venue = "Invalid venue.";
    } else {
      const trimmedVenue = record.venue.trim();
      if (trimmedVenue.length > INVITATION_MAX_VENUE) {
        errors.venue = "Venue is too long.";
      } else {
        normalizedVenue = trimmedVenue || null;
      }
    }
  }

  // City: optional/nullable, <= 120 chars
  let normalizedCity: string | null = null;
  if (record.city !== undefined && record.city !== null) {
    if (typeof record.city !== "string") {
      errors.city = "Invalid city.";
    } else {
      const trimmedCity = record.city.trim();
      if (trimmedCity.length > INVITATION_MAX_CITY) {
        errors.city = "City is too long.";
      } else {
        normalizedCity = trimmedCity || null;
      }
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      title: (record.title as string).trim(),
      templateId: record.templateId as string,
      eventDate: normalizedDate,
      venue: normalizedVenue,
      city: normalizedCity,
    },
  };
}

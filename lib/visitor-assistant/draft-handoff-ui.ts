import {
  createInvitationLocalDraft,
  type InvitationLocalDraftPayload,
} from "@/lib/invitation-local-draft";
import type { DraftEnvelope } from "@/lib/local-draft-envelope";
import { getInvitationTemplateDefinition } from "@/lib/invitation-template-registry";
import { validateInvitationDraftInput } from "./invitation-schema";
import type { VisitorLocale } from "./types";
import {
  buildVisitorDraftPromotePath,
  buildVisitorDraftSignupPath,
  buildVisitorLocalDraftPayload,
  type VisitorDraftSummary,
} from "./ui-helpers";

const ALLOWED_SUMMARY_KEYS = new Set([
  "title",
  "templateId",
  "templateName",
  "eventDate",
  "venue",
  "city",
]);

/** Validate the structured model result and derive its display name from the live registry. */
export function normalizeVisitorDraftSummary(raw: unknown): VisitorDraftSummary | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;

  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some((key) => !ALLOWED_SUMMARY_KEYS.has(key))) return null;

  const checked = validateInvitationDraftInput({
    title: record.title,
    templateId: record.templateId,
    eventDate: record.eventDate,
    venue: record.venue,
    city: record.city,
  });
  if (!checked.ok) return null;

  const template = getInvitationTemplateDefinition(checked.data.templateId);
  if (!template || template.publicationStatus !== "published") return null;

  return { ...checked.data, templateName: template.name };
}

export interface VisitorDraftHandoffDependencies {
  getSignedIn: () => Promise<boolean>;
  getActiveDraftId: () => string | null;
  setActiveDraftId: (draftId: string) => void;
  clearActiveDraftId: () => void;
  probeStorage: () => void;
  loadDraft: (draftId: string) => Promise<DraftEnvelope<InvitationLocalDraftPayload> | null>;
  saveDraft: (envelope: DraftEnvelope<InvitationLocalDraftPayload>) => Promise<void>;
  deleteDraft: (draftId: string) => Promise<void>;
  isExpired: (envelope: DraftEnvelope<InvitationLocalDraftPayload>) => boolean;
  createDraftId: () => string;
}

export type VisitorDraftHandoffResult =
  | { kind: "saved"; draftId: string; targetPath: string }
  | { kind: "conflict"; existingDraftId: string; templateId: string }
  | { kind: "invalid" }
  | { kind: "auth_error" }
  | { kind: "storage_error" };

/**
 * Saves only after an explicit UI action. The active pointer is verified before
 * navigation; failures clean up the new envelope and restore the previous pointer.
 */
export async function persistVisitorDraftHandoff(params: {
  summary: VisitorDraftSummary;
  locale: VisitorLocale;
  replaceExistingDraftId?: string;
  dependencies: VisitorDraftHandoffDependencies;
}): Promise<VisitorDraftHandoffResult> {
  const { summary, locale, dependencies } = params;
  const normalized = normalizeVisitorDraftSummary(summary);
  if (!normalized) return { kind: "invalid" };

  let signedIn: boolean;
  try {
    signedIn = await dependencies.getSignedIn();
  } catch {
    return { kind: "auth_error" };
  }

  let previousDraftId: string | null = null;
  let existingDraft: DraftEnvelope<InvitationLocalDraftPayload> | null = null;
  try {
    previousDraftId = dependencies.getActiveDraftId();
    if (previousDraftId) {
      existingDraft = await dependencies.loadDraft(previousDraftId);
    }
  } catch {
    return { kind: "storage_error" };
  }

  const activeDraftIsUsable =
    Boolean(previousDraftId && existingDraft && !dependencies.isExpired(existingDraft));
  if (activeDraftIsUsable && params.replaceExistingDraftId !== previousDraftId) {
    return {
      kind: "conflict",
      existingDraftId: previousDraftId as string,
      templateId: existingDraft?.payload.templateId ?? normalized.templateId,
    };
  }

  try {
    dependencies.probeStorage();
  } catch {
    return { kind: "storage_error" };
  }

  let draftId: string;
  let envelope: DraftEnvelope<InvitationLocalDraftPayload>;
  try {
    draftId = dependencies.createDraftId();
    const payload = buildVisitorLocalDraftPayload(normalized, locale);
    envelope = createInvitationLocalDraft(draftId, payload);
  } catch {
    return { kind: "storage_error" };
  }
  let saved = false;
  let activePointerChanged = false;

  try {
    await dependencies.saveDraft(envelope);
    saved = true;

    dependencies.setActiveDraftId(draftId);
    activePointerChanged = true;
    if (dependencies.getActiveDraftId() !== draftId) {
      throw new Error("Active draft pointer was not persisted.");
    }

    if (activeDraftIsUsable && previousDraftId) {
      await dependencies.deleteDraft(previousDraftId);
    }

    return {
      kind: "saved",
      draftId,
      targetPath: signedIn
        ? buildVisitorDraftPromotePath(draftId, normalized.templateId)
        : buildVisitorDraftSignupPath(draftId, normalized.templateId),
    };
  } catch {
    if (activePointerChanged) {
      try {
        if (previousDraftId) dependencies.setActiveDraftId(previousDraftId);
        else dependencies.clearActiveDraftId();
      } catch {
        // Keep the no-navigation guarantee even if recovery storage also fails.
      }
    }
    if (saved) {
      try {
        await dependencies.deleteDraft(draftId);
      } catch {
        // An orphaned envelope is not reachable after the pointer is restored.
      }
    }
    return { kind: "storage_error" };
  }
}

/**
 * lib/ai/registry/actions/save-knowledge-note.ts
 *
 * ActionDefinition for save_knowledge_note. The title/body rules are NOT defined here:
 * they live once in lib/ai/organizer-knowledge-shared.ts (validateNoteTitle/validateNoteBody)
 * and are referenced by `fields`, by live propose (proposeKnowledgeNote) and by the
 * validateKnowledgeNoteContent wrapper, so a rule change affects every path.
 *
 * Confirm-side dispatch in lib/actions/organizer-ai.ts is registry-first (commit 6) via
 * lib/ai/registry/executors.ts's type -> executor map (commit 8).
 */

import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import { validateNoteTitle, validateNoteBody } from "@/lib/ai/organizer-knowledge-shared";
import type { ActionDefinition } from "../types";

export interface SaveKnowledgeNoteParams {
  title: string;
  body: string;
}

export const SAVE_KNOWLEDGE_NOTE_ACTION: ActionDefinition<SaveKnowledgeNoteParams> = {
  type: "save_knowledge_note",
  toolName: "proposeKnowledgeNote",
  table: "organizer_ai_knowledge_notes",
  scope: { kind: "direct", column: "tenant_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    title: { validate: (value) => validateNoteTitle(value) },
    body: { validate: (value) => validateNoteBody(value) },
  },
  writableColumns: ["title", "body"],
  // No checkStale: knowledge notes have no stale-state check today (unlike store_hours_update),
  // and this port must not add one as a side effect.
};

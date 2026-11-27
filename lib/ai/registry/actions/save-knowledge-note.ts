/**
 * lib/ai/registry/actions/save-knowledge-note.ts
 *
 * ActionDefinition port for save_knowledge_note (commit 3). PARTIAL port by
 * design: only the propose-side role gate is actually wired to this
 * definition (see lib/ai/organizer-tools.ts's proposeKnowledgeNote). The
 * confirm-side dispatch in lib/actions/organizer-ai.ts is NOT rewired —
 * that function is shared by all four actions (including store_hours_update's
 * staleness logic), and replacing its if/else branch with a generic
 * registry-driven executor is a larger, higher-risk change deferred to a
 * later commit. This entry's `fields` therefore document the action's field
 * allowlist (title, body — matching exactly what proposeKnowledgeNote stores
 * and confirmActionProposalAction reads) but are not yet re-run at confirm
 * time, and `execute` is not yet called by the confirm dispatcher.
 *
 * These per-field validators independently reproduce every check
 * validateKnowledgeNoteContent (organizer-knowledge-shared.ts) applies to
 * title and body (length, secrets, email, phone, card numbers) — there is no
 * real cross-field dependency to lose, since the original applies the same
 * pattern set to each string independently. validateKnowledgeNoteContent
 * itself remains the live, authoritative call inside proposeKnowledgeNote;
 * this definition is not yet substituted in for it.
 */

import { ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import {
  NOTE_TITLE_MAX_LENGTH,
  NOTE_BODY_MAX_LENGTH,
  SECRET_RE,
  EMAIL_RE,
  PHONE_RE,
  CARD_RE,
} from "@/lib/ai/organizer-knowledge-shared";
import type { ActionDefinition } from "../types";

export interface SaveKnowledgeNoteParams {
  title: string;
  body: string;
}

export const SAVE_KNOWLEDGE_NOTE_ACTION: ActionDefinition<SaveKnowledgeNoteParams> = {
  type: "save_knowledge_note",
  table: "organizer_ai_knowledge_notes",
  scope: { kind: "direct", column: "tenant_id" },
  minimumRole: ENTITY_ROLES_MANAGE,
  fields: {
    title: {
      validate: (value) => {
        const title = String(value ?? "").trim();
        if (!title) throw new Error("Note title is required.");
        if (title.length > NOTE_TITLE_MAX_LENGTH) {
          throw new Error(`Note title cannot exceed ${NOTE_TITLE_MAX_LENGTH} characters.`);
        }
        if (SECRET_RE.test(title)) {
          throw new Error("Knowledge notes cannot contain API keys, private credentials, or secrets.");
        }
        if (EMAIL_RE.test(title)) {
          throw new Error("Knowledge notes cannot contain customer email addresses. Keep notes policy-focused.");
        }
        if (PHONE_RE.test(title)) {
          throw new Error("Knowledge notes cannot contain customer phone numbers. Keep notes policy-focused.");
        }
        if (CARD_RE.test(title)) {
          throw new Error("Knowledge notes cannot contain credit card numbers or financial account numbers.");
        }
        return title;
      },
    },
    body: {
      validate: (value) => {
        const body = String(value ?? "").trim();
        if (!body) throw new Error("Note content is required.");
        if (body.length > NOTE_BODY_MAX_LENGTH) {
          throw new Error(`Note content cannot exceed ${NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.`);
        }
        if (SECRET_RE.test(body)) {
          throw new Error("Knowledge notes cannot contain API keys, private credentials, or secrets.");
        }
        if (EMAIL_RE.test(body)) {
          throw new Error("Knowledge notes cannot contain customer email addresses. Keep notes policy-focused.");
        }
        if (PHONE_RE.test(body)) {
          throw new Error("Knowledge notes cannot contain customer phone numbers. Keep notes policy-focused.");
        }
        if (CARD_RE.test(body)) {
          throw new Error("Knowledge notes cannot contain credit card numbers or financial account numbers.");
        }
        return body;
      },
    },
  },
  // No checkStale: knowledge notes have no stale-state check today (unlike store_hours_update),
  // and this port must not add one as a side effect.
};

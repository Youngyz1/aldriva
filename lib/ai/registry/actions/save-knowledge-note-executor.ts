/**
 * lib/ai/registry/actions/save-knowledge-note-executor.ts
 *
 * Registry-first confirm executor for save_knowledge_note (commit 6). Called by
 * confirmActionProposalAction (lib/actions/organizer-ai.ts) only after resolveFields has
 * already re-validated the stored proposal parameters through SAVE_KNOWLEDGE_NOTE_ACTION.fields
 * — `params` here is the resolved, trimmed { title, body }, never a raw read of
 * proposal.parameters.
 *
 * Not re-exported from lib/ai/registry/index.ts: server-only, imported directly where needed
 * so the registry barrel (and anything that merely wants types/resolveFields) never pulls in a
 * live Supabase admin client as a side effect.
 */
import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";
import { MAX_NOTES_PER_TENANT } from "@/lib/ai/organizer-knowledge-shared";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import type { SaveKnowledgeNoteParams } from "./save-knowledge-note";

export async function executeSaveKnowledgeNote(
  admin: ReturnType<typeof createSupabaseAdmin>,
  ctx: TenantToolContext,
  params: SaveKnowledgeNoteParams
): Promise<{ noteId: string; title: string }> {
  // Check notes-per-tenant limit (same check as before the registry port, now sourced
  // from the shared constant instead of a locally duplicated literal).
  const { count, error: countErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", ctx.tenantId);

  if (countErr) {
    throw new Error("Failed to verify note count.");
  }
  if ((count || 0) >= MAX_NOTES_PER_TENANT) {
    throw new SafeConfirmError(
      "note_limit",
      `Maximum limit of ${MAX_NOTES_PER_TENANT} knowledge notes reached for this business.`
    );
  }

  const { data: note, error: insertErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .insert({
      tenant_id: ctx.tenantId,
      title: params.title,
      body: params.body,
      created_by: ctx.userId,
      updated_by: ctx.userId,
    })
    .select("id, title")
    .single();

  if (insertErr || !note) {
    throw new Error(`Failed to save knowledge note: ${insertErr?.message || "Unknown error"}`);
  }

  return { noteId: note.id, title: note.title };
}

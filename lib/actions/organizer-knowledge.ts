"use server";
/**
 * lib/actions/organizer-knowledge.ts
 *
 * Server Actions for managing Organizer AI Business Profile & Knowledge Notes.
 *
 * Enforces:
 * - Read access: all entity members (owner, admin, manager, editor, finance, viewer).
 * - Write access: owner, admin, manager only.
 * - Max limits: 100 notes per tenant, title <= 100 chars, body <= 1,500 chars.
 * - Secret / customer PII rejection.
 * - Audit trail logging to ai_tool_invocations.
 */

import { getCurrentUser } from "@/lib/auth";
import { getEntityRole, ENTITY_ROLES_ALL, ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import {
  BusinessProfile,
  KnowledgeNote,
  validateKnowledgeNoteContent,
  loadBusinessProfile,
  loadKnowledgeNotes,
} from "@/lib/ai/organizer-knowledge";
import { logToolInvocation, TenantToolContext } from "@/lib/ai/tools/tenant/tool-context";

export interface KnowledgeDataResult {
  ok: boolean;
  profile?: BusinessProfile | null;
  notes?: KnowledgeNote[];
  canEdit?: boolean;
  error?: string;
}

export interface MutationResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function getKnowledgeDataAction(
  organizerId: string
): Promise<KnowledgeDataResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) {
    return { ok: false, error: "Access denied: you are not a member of this organization." };
  }

  const canEdit = ENTITY_ROLES_MANAGE.includes(role);
  const [profile, notes] = await Promise.all([
    loadBusinessProfile(organizerId),
    loadKnowledgeNotes(organizerId),
  ]);

  return {
    ok: true,
    profile,
    notes,
    canEdit,
  };
}

export async function saveBusinessProfileAction(
  organizerId: string,
  profileData: {
    what_business_does?: string;
    location?: string;
    opening_hours?: string;
    tone_of_voice?: string;
    house_rules?: string;
    contact_routing?: string;
  }
): Promise<MutationResult<BusinessProfile>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return { ok: false, error: "Access denied: only owners, admins, and managers can update the business profile." };
  }

  const admin = createSupabaseAdmin();
  const upsertPayload = {
    tenant_id: organizerId,
    what_business_does: (profileData.what_business_does || "").trim(),
    location: (profileData.location || "").trim(),
    opening_hours: (profileData.opening_hours || "").trim(),
    tone_of_voice: (profileData.tone_of_voice || "").trim(),
    house_rules: (profileData.house_rules || "").trim(),
    contact_routing: (profileData.contact_routing || "").trim(),
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  };

  const { data, error } = await admin
    .from("organizer_ai_business_profiles")
    .upsert(upsertPayload, { onConflict: "tenant_id" })
    .select()
    .single();

  const ctx: TenantToolContext = {
    tenantId: organizerId,
    userId: user.id,
    role,
  };

  if (error || !data) {
    await logToolInvocation(
      ctx,
      null,
      "saveBusinessProfile",
      { organizerId },
      "allowed",
      "error",
      0,
      error?.message || "Failed to save profile"
    );
    return { ok: false, error: `Failed to save business profile: ${error?.message || "Unknown error"}` };
  }

  await logToolInvocation(
    ctx,
    null,
    "saveBusinessProfile",
    { organizerId, fieldsUpdated: Object.keys(profileData) },
    "allowed",
    "success",
    1
  );

  return { ok: true, data: data as BusinessProfile };
}

export async function createKnowledgeNoteAction(
  organizerId: string,
  data: { title: string; body: string }
): Promise<MutationResult<KnowledgeNote>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return { ok: false, error: "Access denied: only owners, admins, and managers can create knowledge notes." };
  }

  // Validate limits and content (no secrets, no customer PII)
  const validation = validateKnowledgeNoteContent(data.title, data.body);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const admin = createSupabaseAdmin();

  // Check 100 notes limit per tenant
  const { count, error: countErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", organizerId);

  if (countErr) {
    return { ok: false, error: "Failed to verify note count." };
  }
  if ((count || 0) >= 100) {
    return { ok: false, error: "Maximum limit of 100 knowledge notes reached for this business." };
  }

  const insertPayload = {
    tenant_id: organizerId,
    title: data.title.trim(),
    body: data.body.trim(),
    created_by: user.id,
    updated_by: user.id,
  };

  const { data: note, error: insertErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .insert(insertPayload)
    .select()
    .single();

  const ctx: TenantToolContext = {
    tenantId: organizerId,
    userId: user.id,
    role,
  };

  if (insertErr || !note) {
    await logToolInvocation(
      ctx,
      null,
      "createKnowledgeNote",
      { title: data.title.trim().slice(0, 50) },
      "allowed",
      "error",
      0,
      insertErr?.message
    );
    return { ok: false, error: `Failed to create note: ${insertErr?.message || "Unknown error"}` };
  }

  await logToolInvocation(
    ctx,
    null,
    "createKnowledgeNote",
    { noteId: note.id, title: note.title },
    "allowed",
    "success",
    1
  );

  return { ok: true, data: note as KnowledgeNote };
}

export async function updateKnowledgeNoteAction(
  organizerId: string,
  noteId: string,
  data: { title: string; body: string }
): Promise<MutationResult<KnowledgeNote>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return { ok: false, error: "Access denied: only owners, admins, and managers can edit knowledge notes." };
  }

  const validation = validateKnowledgeNoteContent(data.title, data.body);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const admin = createSupabaseAdmin();
  const updatePayload = {
    title: data.title.trim(),
    body: data.body.trim(),
    updated_at: new Date().toISOString(),
    updated_by: user.id,
  };

  const { data: note, error: updateErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .update(updatePayload)
    .eq("id", noteId)
    .eq("tenant_id", organizerId)
    .select()
    .single();

  const ctx: TenantToolContext = {
    tenantId: organizerId,
    userId: user.id,
    role,
  };

  if (updateErr || !note) {
    await logToolInvocation(
      ctx,
      null,
      "updateKnowledgeNote",
      { noteId },
      "allowed",
      "error",
      0,
      updateErr?.message
    );
    return { ok: false, error: `Failed to update note: ${updateErr?.message || "Note not found"}` };
  }

  await logToolInvocation(
    ctx,
    null,
    "updateKnowledgeNote",
    { noteId: note.id, title: note.title },
    "allowed",
    "success",
    1
  );

  return { ok: true, data: note as KnowledgeNote };
}

export async function deleteKnowledgeNoteAction(
  organizerId: string,
  noteId: string
): Promise<MutationResult<null>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return { ok: false, error: "Access denied: only owners, admins, and managers can delete knowledge notes." };
  }

  const admin = createSupabaseAdmin();
  const { error: delErr } = await admin
    .from("organizer_ai_knowledge_notes")
    .delete()
    .eq("id", noteId)
    .eq("tenant_id", organizerId);

  const ctx: TenantToolContext = {
    tenantId: organizerId,
    userId: user.id,
    role,
  };

  if (delErr) {
    await logToolInvocation(
      ctx,
      null,
      "deleteKnowledgeNote",
      { noteId },
      "allowed",
      "error",
      0,
      delErr.message
    );
    return { ok: false, error: `Failed to delete note: ${delErr.message}` };
  }

  await logToolInvocation(
    ctx,
    null,
    "deleteKnowledgeNote",
    { noteId },
    "allowed",
    "success",
    1
  );

  return { ok: true };
}

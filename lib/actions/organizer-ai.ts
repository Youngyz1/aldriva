"use server";
/**
 * lib/actions/organizer-ai.ts
 *
 * Server Actions for the Organizer AI Assistant (Phase 13).
 *
 * Guarantees:
 * 1. Strict tenant isolation & authentication on every action.
 * 2. Proposal flow: Executed parameters are read strictly from the server-side
 *    organizer_ai_proposals row — NEVER from model-supplied or client-supplied payloads.
 * 3. Single-use and expiry enforcement.
 * 4. User role re-check at confirmation time.
 * 5. Complete audit trail in ai_tool_invocations and proposal execution_result.
 */

import { getCurrentUser } from "@/lib/auth";
import { getEntityRole, ENTITY_ROLES_ALL, ENTITY_ROLES_MANAGE } from "@/lib/entity-auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { runOrganizerAssistantTurn, AssistantTurnResult } from "@/lib/ai/organizer-assistant-engine";
import type { ActionProposalResult } from "@/lib/ai/organizer-tools";
import { TenantToolContext, logToolInvocation } from "@/lib/ai/tools/tenant/tool-context";
import { AIMessage } from "@/lib/ai/types";
import { ACTION_REGISTRY } from "@/lib/ai/registry";
import { resolveFields, FieldValidationError } from "@/lib/ai/registry/resolve-fields";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import { getRegistryExecutor } from "@/lib/ai/registry/executors";
import { getKillSwitchState, assertWritesAllowed, AiWritesBlockedError } from "@/lib/ai/kill-switch";
import { checkChatRateLimit, checkConfirmRateLimit } from "@/lib/ai/ai-rate-limit";
import { resolveAiLocale } from "@/lib/ai/locale";
import { t } from "@/lib/ai/messages";
import { MAX_OWNER_MESSAGE_LENGTH } from "@/lib/ai/organizer-knowledge-shared";

/** Discriminates why an ok:false SendMessageResult failed, so callers (the
 * REST route at app/api/org/[id]/ai/chat/route.ts, specifically) can map it
 * to a proper HTTP status instead of a single generic one. Optional and
 * additive: existing callers that only read `ok`/`error` are unaffected. */
export type SendMessageErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "validation"
  | "ai_disabled"
  | "ai_rate_limited"
  | "server_error";

export interface SendMessageResult {
  ok: boolean;
  text?: string;
  proposal?: ActionProposalResult | null;
  /** Commit 15b: additional proposals beyond the first, when one owner
   * message contained several statements and 2+ were confirmed via the
   * ask-first LIST flow. Strictly additive -- `proposal` keeps its exact
   * existing meaning, this is undefined on every pre-15b response shape. */
  additionalProposals?: ActionProposalResult[];
  /** Commit 15d-2: set only when this reply IS a fresh ask-first prompt
   * (single or list), so the chat UI can render one-tap Save/Don't-save
   * buttons without inspecting a loosely-typed refusal string. Derived
   * 1:1 from turnResult.refusalReason, exactly like the `kind` row metadata
   * already written below -- never set on any other reply. */
  askFirstKind?: "note_ask_first" | "note_ask_first_list";
  askFirstLocale?: "en" | "fr";
  conversationId?: string;
  error?: string;
  code?: SendMessageErrorCode;
}

export interface ProposalActionResult {
  ok: boolean;
  message?: string;
  result?: Record<string, unknown>;
  error?: string;
}

export async function sendOrganizerMessageAction(
  organizerId: string,
  userMessage: string,
  conversationId?: string
): Promise<SendMessageResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required.", code: "unauthenticated" };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) {
    return { ok: false, error: "Access denied: you are not a member of this organization.", code: "forbidden" };
  }

  const trimmed = (userMessage || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Message cannot be empty.", code: "validation" };
  }
  if (trimmed.length > MAX_OWNER_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message is too long (${trimmed.length} characters). Please keep it under ${MAX_OWNER_MESSAGE_LENGTH} characters.`,
      code: "validation",
    };
  }

  const admin = createSupabaseAdmin();

  // Kill switch ("all" only — chat itself is not a write; a writes-only switch
  // still allows chat/reads and is enforced deeper, at the specific write call)
  // and the chat rate limit, both BEFORE any persistence or model call: a
  // blocked/rate-limited request must never create a conversation row or
  // insert an inbound message, otherwise it would leave a stray open
  // conversation with no reply. Resolve locale only on this blocked path.
  const killSwitch = await getKillSwitchState(organizerId);
  if (killSwitch.blocked === "all") {
    const locale = await resolveAiLocale(user.id);
    return { ok: false, error: t("ai_disabled", locale), code: "ai_disabled" };
  }

  const chatRateOutcome = await checkChatRateLimit(user.id, organizerId);
  if (chatRateOutcome === "limited") {
    const locale = await resolveAiLocale(user.id);
    return { ok: false, error: t("ai_rate_limited", locale), code: "ai_rate_limited" };
  }
  if (chatRateOutcome === "unavailable") {
    const locale = await resolveAiLocale(user.id);
    return { ok: false, error: t("ai_disabled", locale), code: "ai_disabled" };
  }

  let currentConvId = conversationId;

  // Resolve or create conversation
  if (!currentConvId) {
    const { data: conv, error: convError } = await admin
      .from("conversations")
      .insert({
        tenant_id: organizerId,
        channel: "dashboard_assistant",
        status: "open",
        metadata: { title: trimmed.slice(0, 40), created_by_user_id: user.id },
      })
      .select("id")
      .single();

    if (convError || !conv) {
      return { ok: false, error: "Failed to create conversation.", code: "server_error" };
    }
    currentConvId = conv.id;
  }

  // Fetch recent conversation history. Newest 10 first (descending), then
  // reversed back into chronological order below -- ordering ascending with
  // the same limit would instead return the conversation's OLDEST 10
  // messages forever, once it grows past 10 total.
  const { data: msgRows } = await admin
    .from("messages")
    .select("sender_type, content, created_at, metadata")
    .eq("conversation_id", currentConvId)
    .order("created_at", { ascending: false })
    .limit(10);

  // Commit 15a: `metadata` is carried through so the engine's own gates (the
  // ask-first conversational-note confirmation, specifically) can read back
  // provenance it itself wrote on a prior outbound reply -- see
  // lib/ai/types.ts's AIMessage.metadata doc comment for why this must never
  // reach an AI provider (the engine strips it before building the provider
  // message array).
  const history: AIMessage[] = (msgRows || [])
    .slice()
    .reverse()
    .map((m) => ({
      role: m.sender_type === "organizer" ? "user" : "assistant",
      content: m.content || "",
      metadata: m.metadata && typeof m.metadata === "object" ? (m.metadata as Record<string, unknown>) : undefined,
    }));

  // Store user message
  await admin.from("messages").insert({
    conversation_id: currentConvId,
    tenant_id: organizerId,
    direction: "inbound",
    sender_type: "organizer",
    content: trimmed,
    metadata: { user_id: user.id },
  });

  // Construct tenant tool context
  const ctx: TenantToolContext = {
    tenantId: organizerId,
    userId: user.id,
    role,
    conversationId: currentConvId,
  };

  // Run the assistant turn. runOrganizerAssistantTurn already catches its own provider
  // errors and returns a graceful result, so this catch is a last-resort safety net for
  // anything else unexpected — it must still log the real cause (never the message text,
  // just the conversation id) and must never leave the just-stored inbound message as an
  // orphan with no reply: store a system failure note so the thread shows what happened.
  let turnResult: AssistantTurnResult;
  try {
    turnResult = await runOrganizerAssistantTurn(trimmed, history, ctx);
  } catch (err: unknown) {
    console.error(
      `[organizer-ai] sendOrganizerMessageAction: turn threw for conversation ${currentConvId}:`,
      err instanceof Error ? err.message : String(err)
    );
    const failureText = "Something went wrong while processing that. Please try again.";
    await admin.from("messages").insert({
      conversation_id: currentConvId,
      tenant_id: organizerId,
      direction: "outbound",
      sender_type: "ai",
      content: failureText,
      metadata: { has_proposal: false, proposal_id: null, tool_steps: 0, turn_failed: true },
    });
    return { ok: false, error: failureText, conversationId: currentConvId, code: "server_error" };
  }

  // Store assistant response
  await admin.from("messages").insert({
    conversation_id: currentConvId,
    tenant_id: organizerId,
    direction: "outbound",
    sender_type: "ai",
    content: turnResult.text,
    metadata: {
      has_proposal: Boolean(turnResult.proposal),
      proposal_id: turnResult.proposal?.proposalId || null,
      // Commit 15b: the proposal ids beyond the first, when one owner
      // message produced several notes via the ask-first LIST flow.
      // snake_case to match every other key already on this row.
      additional_proposal_ids: (turnResult.additionalProposals || []).map((p) => p.proposalId),
      tool_steps: turnResult.toolStepsCount,
      // Commit 15a: marks this exact reply as the ask-first conversational-note
      // prompt, so a later "yes" can anchor its recovery to this specific row
      // via history metadata (role + kind + anchored template, all three).
      // Commit 15b: "note_ask_first_list" is the SAME marker for the list
      // template -- step 2c's recovery gates on this string matching the
      // template it actually reads back, so the two kinds are never
      // interchangeable.
      ...(turnResult.refusalReason === "note_ask_first" ? { kind: "note_ask_first" } : {}),
      ...(turnResult.refusalReason === "note_ask_first_list" ? { kind: "note_ask_first_list" } : {}),
      // Commit 15d-0: diagnostic-only, additive. Null on every turn that
      // never reached step 5b (greeting, ask-first short-circuit, etc.) --
      // see AssistantTurnResult's doc comment. Lets the notes-retrieval
      // path be verified live via SQL, with zero extra model calls.
      notes_total: turnResult.notesTotal ?? null,
      notes_included: turnResult.notesIncluded ?? null,
      notes_included_mode: turnResult.notesIncludedMode ?? null,
      // Commit 15e: diagnostic-only, additive. Never the raw error text --
      // only the coarse classified code and, when extractable, the bare
      // HTTP status number (see classifyProviderError's doc comment).
      provider_error_code: turnResult.providerErrorCode ?? null,
      provider_error_status: turnResult.providerErrorStatus ?? null,
      // Commit 16d: diagnostic-only, additive. "primary"/"fallback"/null --
      // never the provider's key or raw error text (see AssistantTurnResult's
      // own doc comment on providerUsed).
      provider_used: turnResult.providerUsed ?? null,
    },
  });

  return {
    ok: true,
    text: turnResult.text,
    proposal: turnResult.proposal,
    additionalProposals: turnResult.additionalProposals,
    ...(turnResult.refusalReason === "note_ask_first" ? { askFirstKind: "note_ask_first" as const } : {}),
    ...(turnResult.refusalReason === "note_ask_first_list" ? { askFirstKind: "note_ask_first_list" as const } : {}),
    askFirstLocale: turnResult.askFirstLocale,
    conversationId: currentConvId,
  };
}

export async function confirmActionProposalAction(
  organizerId: string,
  proposalId: string
): Promise<ProposalActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  // Re-check role at confirm time (never trust client or proposal creation role)
  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return {
      ok: false,
      error: "Permission denied: confirming actions requires manager, admin, or owner role.",
    };
  }

  const admin = createSupabaseAdmin();

  // Fetch proposal row
  const { data: proposal, error: fetchError } = await admin
    .from("organizer_ai_proposals")
    .select("*")
    .eq("id", proposalId)
    .eq("tenant_id", organizerId)
    .maybeSingle();

  if (fetchError || !proposal) {
    return { ok: false, error: "Action proposal not found." };
  }

  // Bind to the user who created the proposal (no cross-user confirm), before any action branch.
  // Fail closed: a row with no user_id is refused exactly like a mismatch. organizer_ai_proposals.user_id
  // is NOT NULL at the DB level (migration_270), so a null here only happens if that constraint is ever
  // bypassed (e.g. a service-role write outside the normal insert path) — treat it as untrusted, not benign.
  if (!proposal.user_id || proposal.user_id !== user.id) {
    return { ok: false, error: "This proposal was created by a different user." };
  }

  // Registry role re-check, before any state transition: the early role check above
  // already gates confirm generally (ENTITY_ROLES_MANAGE), but a registry entry can
  // declare a narrower minimumRole. Looked up and checked here -- before the
  // terminal-state check, expiry check, and atomic claim -- so a denial never claims
  // the row: it stays 'pending' (not 'failed'), and the owner can simply retry with a
  // sufficient role instead of needing a fresh proposal. registryDef is reused below
  // (after the claim) rather than looked up a second time.
  const registryDef = ACTION_REGISTRY.find((d) => d.type === proposal.action_type);
  if (registryDef && !registryDef.minimumRole.includes(role)) {
    return {
      ok: false,
      error: "Permission denied: confirming this action requires manager, admin, or owner role.",
    };
  }

  // 'executing' and 'failed' are terminal from the caller's point of view. A crash between
  // the atomic claim (pending -> executing, below) and the finalize update deliberately
  // leaves the row stuck in 'executing' forever — it is never auto-retried, because retrying
  // blindly could re-run a side effect (e.g. a second promo code) if the crash happened after
  // the side effect but before the row was marked confirmed. Same reasoning for 'failed': the
  // action already ran its course and must not be re-attempted from stale stored parameters.
  // The owner's only path forward in both cases is asking the assistant for a new proposal.
  if (proposal.status === "executing" || proposal.status === "failed") {
    return {
      ok: false,
      error: "This action could not be completed and cannot be retried. Please ask the assistant to generate a new proposal.",
    };
  }

  // Expiration check: 15 minute limit
  const isExpired = new Date(proposal.expires_at).getTime() < Date.now();
  if (isExpired) {
    await admin
      .from("organizer_ai_proposals")
      .update({ status: "expired" })
      .eq("id", proposalId)
      .eq("status", "pending");
    return {
      ok: false,
      error: "This proposal has expired. Please ask the assistant to generate a new proposal.",
    };
  }

  // Kill switch ("all" or "writes" -- confirm is itself always a write) and
  // the confirm rate limit, both strictly before the atomic claim: a denial
  // here leaves the proposal row completely untouched (still 'pending'), so
  // the owner can simply retry later instead of needing a fresh proposal --
  // same guarantee the role checks above already make.
  try {
    await assertWritesAllowed({ tenantId: organizerId, userId: user.id });
  } catch (err: unknown) {
    if (err instanceof AiWritesBlockedError) {
      return { ok: false, error: err.message };
    }
    throw err;
  }

  const confirmRateOutcome = await checkConfirmRateLimit(user.id, organizerId);
  if (confirmRateOutcome === "limited") {
    const locale = await resolveAiLocale(user.id);
    return { ok: false, error: t("ai_rate_limited", locale) };
  }
  if (confirmRateOutcome === "unavailable") {
    const locale = await resolveAiLocale(user.id);
    return { ok: false, error: t("ai_disabled", locale) };
  }

  // Atomic claim: pending -> executing (before any side effect)
  const { data: claimedRows, error: claimError } = await admin
    .from("organizer_ai_proposals")
    .update({
      status: "executing",
      executed_by_user_id: user.id,
    })
    .eq("id", proposalId)
    .eq("tenant_id", organizerId)
    .eq("status", "pending")
    .select("id");
  if (claimError) {
    // The database itself refused the claim write (e.g. a constraint violation) — this is a
    // different failure than "someone else already confirmed it" and must not be reported
    // to the owner as if it were a normal race. Real error stays server-side only.
    console.error(
      "[organizer-ai] confirmActionProposalAction: claim update was refused by the database:",
      claimError.message || claimError
    );
    return {
      ok: false,
      error: "We couldn't start processing this action. Please try again in a moment or ask the assistant for a new proposal.",
    };
  }
  if (!claimedRows || claimedRows.length === 0) {
    return { ok: false, error: "This proposal was already confirmed or is no longer pending." };
  }

  // Execute stored parameters based on action_type
  let executionResult: Record<string, unknown> = {};

  try {
    // Built once here and reused for the final logToolInvocation below (same shape as
    // every other TenantToolContext in this function) — never rebuilt a second time.
    const ctx: TenantToolContext = {
      tenantId: organizerId,
      userId: user.id,
      role,
      conversationId: proposal.conversation_id,
    };

    if (registryDef) {
      // Re-validate every stored field through the same rules propose-time used — a stored
      // value that no longer validates (rule changed, or the row was tampered with) must
      // never reach an executor. Never leak the field name or validator message to the
      // owner: that's server-side diagnostic detail, not something safe to show them.
      let params: Record<string, unknown>;
      try {
        params = await resolveFields(registryDef, proposal.parameters, ctx);
      } catch (err: unknown) {
        if (err instanceof FieldValidationError) {
          console.error(
            `[organizer-ai] confirmActionProposalAction: stored parameter failed re-validation (field "${err.field}"):`,
            err.message
          );
        } else {
          console.error(
            "[organizer-ai] confirmActionProposalAction: resolveFields threw unexpectedly:",
            err instanceof Error ? err.message : String(err)
          );
        }
        throw new SafeConfirmError(
          "invalid_parameters",
          "This proposal is no longer valid. Please ask me again and I'll prepare a fresh proposal."
        );
      }

      // Re-checked against live data (e.g. a hours proposal going stale between propose
      // and confirm) after fields are known-valid, before any write. A no-op for an
      // action with no checkStale (e.g. save_knowledge_note). rawParams (the stored,
      // unresolved proposal.parameters) is passed through for the rare check that needs
      // a field resolveFields itself would never surface (store_hours_update's legacy
      // "hours"-shape detection).
      await registryDef.checkStale?.(params, ctx, proposal.parameters);

      const executor = getRegistryExecutor(registryDef.type);
      if (!executor) {
        // A registered ActionDefinition with no wired executor is scaffolding only —
        // it must never silently no-op.
        throw new Error(`Registry action type has no wired executor: ${registryDef.type}`);
      }
      executionResult = await executor(admin, ctx, params);
    } else {
      throw new Error(`Unsupported action type: ${proposal.action_type}`);
    }

    // Finalize confirmed
    await admin
      .from("organizer_ai_proposals")
      .update({
        status: "confirmed",
        confirmed_at: new Date().toISOString(),
        executed_by_user_id: user.id,
        execution_result: executionResult,
      })
      .eq("id", proposalId)
      .eq("status", "executing");

    logToolInvocation(
      ctx,
      null,
      `confirm_${proposal.action_type}`,
      proposal.parameters,
      "allowed",
      "success",
      1
    );

    return {
      ok: true,
      message: `Action confirmed successfully: ${proposal.title}.`,
      result: executionResult,
    };
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    // Raw message (which may embed a raw DB/driver error) is logged server-side only.
    console.error("[organizer-ai] confirmActionProposalAction execution failed:", rawMsg);
    const isSafe = err instanceof SafeConfirmError;
    // Audit storage gets a sanitized code, never the raw (possibly DB-sourced) message.
    await admin
      .from("organizer_ai_proposals")
      .update({
        status: "failed",
        executed_by_user_id: user.id,
        execution_result: { error_code: isSafe ? err.code : "unexpected" },
      })
      .eq("id", proposalId)
      .eq("status", "executing");
    // Only pre-written, fixed-text errors (SafeConfirmError) are ever returned to the
    // caller verbatim. Everything else — including DB insert/update failures that embed
    // raw driver error text — collapses to a single generic message.
    if (isSafe) {
      return { ok: false, error: err.message };
    }
    return { ok: false, error: "That didn't go through. Please ask me again and I'll prepare a fresh proposal." };
  }
}

export async function rejectActionProposalAction(
  organizerId: string,
  proposalId: string
): Promise<ProposalActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_MANAGE.includes(role)) {
    return {
      ok: false,
      error: "Permission denied: rejecting actions requires manager, admin, or owner role.",
    };
  }

  const admin = createSupabaseAdmin();
  const { error } = await admin
    .from("organizer_ai_proposals")
    .update({
      status: "rejected",
      rejected_at: new Date().toISOString(),
    })
    .eq("id", proposalId)
    .eq("tenant_id", organizerId)
    .eq("status", "pending");

  if (error) {
    return { ok: false, error: "Failed to dismiss proposal." };
  }

  return { ok: true, message: "Proposal dismissed." };
}

export async function getPendingProposalsAction(organizerId: string) {
  const user = await getCurrentUser();
  if (!user) return [];

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) return [];

  const admin = createSupabaseAdmin();
  const now = new Date().toISOString();

  // Stale pending rows (expires_at already passed, but confirm was never clicked so the
  // 15-minute expiry transition in confirmActionProposalAction never ran) are marked
  // 'expired' here instead of just being filtered out of the list below — otherwise they
  // stay 'pending' in the database forever even though the UI never shows them again.
  await admin
    .from("organizer_ai_proposals")
    .update({ status: "expired" })
    .eq("tenant_id", organizerId)
    .eq("status", "pending")
    .lt("expires_at", now);

  const { data } = await admin
    .from("organizer_ai_proposals")
    .select("id, action_type, title, description, parameters, status, expires_at, created_at")
    .eq("tenant_id", organizerId)
    .eq("status", "pending")
    .gt("expires_at", now)
    .order("created_at", { ascending: false });

  return data || [];
}

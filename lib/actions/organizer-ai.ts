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
import { TenantToolContext, logToolInvocation } from "@/lib/ai/tools/tenant/tool-context";
import { saveOperationalHoursWithClient } from "@/lib/operational-settings";
import { normalizeContent, normalizeHours, type ContentHours } from "@/lib/website-content";
import { loadLiveBusinessSettings } from "@/lib/ai/organizer-knowledge";
import { AIMessage } from "@/lib/ai/types";
import { ACTION_REGISTRY } from "@/lib/ai/registry";
import { resolveFields, FieldValidationError } from "@/lib/ai/registry/resolve-fields";
import { SafeConfirmError } from "@/lib/ai/registry/safe-confirm-error";
import { getRegistryExecutor } from "@/lib/ai/registry/executors";

/** Owner chat messages above this length are rejected before storage or the model ever sees them. */
const MAX_OWNER_MESSAGE_LENGTH = 2000;

export interface SendMessageResult {
  ok: boolean;
  text?: string;
  proposal?: unknown;
  conversationId?: string;
  error?: string;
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
    return { ok: false, error: "Authentication required." };
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) {
    return { ok: false, error: "Access denied: you are not a member of this organization." };
  }

  const trimmed = (userMessage || "").trim();
  if (!trimmed) {
    return { ok: false, error: "Message cannot be empty." };
  }
  if (trimmed.length > MAX_OWNER_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message is too long (${trimmed.length} characters). Please keep it under ${MAX_OWNER_MESSAGE_LENGTH} characters.`,
    };
  }

  const admin = createSupabaseAdmin();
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
      return { ok: false, error: "Failed to create conversation." };
    }
    currentConvId = conv.id;
  }

  // Fetch recent conversation history
  const { data: msgRows } = await admin
    .from("messages")
    .select("sender_type, content, created_at")
    .eq("conversation_id", currentConvId)
    .order("created_at", { ascending: true })
    .limit(10);

  const history: AIMessage[] = (msgRows || []).map((m) => ({
    role: m.sender_type === "organizer" ? "user" : "assistant",
    content: m.content || "",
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
    return { ok: false, error: failureText, conversationId: currentConvId };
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
      tool_steps: turnResult.toolStepsCount,
    },
  });

  return {
    ok: true,
    text: turnResult.text,
    proposal: turnResult.proposal,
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
      // action with no checkStale (e.g. save_knowledge_note).
      await registryDef.checkStale?.(params, ctx);

      const executor = getRegistryExecutor(registryDef.type);
      if (!executor) {
        // A registered ActionDefinition with no wired executor is scaffolding only —
        // it must never silently no-op.
        throw new Error(`Registry action type has no wired executor: ${registryDef.type}`);
      }
      executionResult = await executor(admin, ctx, params);
    } else if (proposal.action_type === "promo_code_create") {
      const params = proposal.parameters as {
        code: string;
        discountType: "percentage" | "fixed_amount";
        discountValue: number;
        minSpend?: number;
        maxUses?: number;
        expiresAt?: string | null;
      };

      const insertPayload: Record<string, unknown> = {
        tenant_id: organizerId,
        code: params.code.trim().toUpperCase(),
        min_subtotal_minor: Math.round((Number(params.minSpend) || 0) * 100),
        max_uses: params.maxUses ? Number(params.maxUses) : null,
        expires_at: params.expiresAt || null,
        is_active: true,
      };

      if (params.discountType === "percentage") {
        insertPayload.percent_off = Math.round(Number(params.discountValue));
      } else {
        const liveSettings = await loadLiveBusinessSettings(organizerId);
        const currency = (liveSettings?.currency || "").trim().toUpperCase();
        if (!currency || currency.length < 3) {
          throw new SafeConfirmError(
            "no_currency",
            "Cannot create a fixed-amount promo code because no business currency is set. Set currency in your website/business settings first."
          );
        }
        insertPayload.fixed_off_minor = Math.round(Number(params.discountValue) * 100);
        insertPayload.fixed_currency = currency;
      }

      const { data: promo, error: promoError } = await admin
        .from("promo_codes")
        .insert(insertPayload)
        .select("id, code")
        .single();

      if (promoError) {
        throw new Error(`Failed to create promo code: ${promoError.message}`);
      }
      executionResult = { promoId: promo.id, code: promo.code };
    } else if (proposal.action_type === "price_change") {
      const params = proposal.parameters as {
        itemType: "menu_item" | "product";
        itemId: string;
        newPrice: number;
      };

      if (params.itemType === "menu_item") {
        const { error: priceError } = await admin
          .from("menu_items")
          .update({
            price: params.newPrice,
            updated_at: new Date().toISOString(),
          })
          .eq("id", params.itemId)
          .eq("organizer_id", organizerId);

        if (priceError) {
          throw new Error(`Failed to update menu item price: ${priceError.message}`);
        }
      } else {
        // products has no price column — the charged price lives on Stripe
        // (products.stripe_price_id), which proposePriceChange now refuses to propose
        // changing (see lib/ai/organizer-tools.ts). This branch only exists defensively
        // for a stale pending proposal created before that refusal existed; it must never
        // attempt the old write, which would always fail against the real schema.
        throw new SafeConfirmError(
          "unsupported_product_price",
          "Store product prices are set through Stripe and can't be changed from here. Please update the price from the Products page."
        );
      }
      executionResult = { itemId: params.itemId, newPrice: params.newPrice };
    } else if (proposal.action_type === "store_hours_update") {
      const params = proposal.parameters as {
        changedHours?: Record<string, unknown>;
        previousHoursSnapshot?: Record<string, unknown> | null;
        changedTodayTag?: { from: string | null; to: string } | null;
        summary?: string;
        // legacy shape fallback
        hours?: unknown;
      };

      if (params.hours && !params.changedHours) {
        // Legacy proposals: reject to be safe (stale risk) — or handle. But better refuse.
        throw new SafeConfirmError(
          "stale_hours",
          "This proposal uses an older format and cannot be confirmed safely. Please request a new hours change proposal."
        );
      }

      const changedHours = (params.changedHours || {}) as Record<string, unknown>;
      const prevSnap = (params.previousHoursSnapshot || null) as Record<string, unknown> | null;

      // Re-read current live hours to detect staleness
      const { data: website } = await admin
        .from("tenant_websites")
        .select("id")
        .eq("tenant_id", organizerId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (!website) {
        throw new SafeConfirmError("no_website", "Create your website first to set opening hours.");
      }
      const websiteId = (website as { id: string }).id;
      const { data: liveRow } = await admin
        .from("website_content")
        .select("content")
        .eq("website_id", websiteId)
        .maybeSingle();
      const liveDoc = normalizeContent(
        ((liveRow as { content?: unknown } | null)?.content ?? {}) as Record<string, unknown>
      );
      const currentHours = normalizeHours(liveDoc.hours) ?? null;

      // Stale check: for each changed day, current must equal snapshot
      const dayKeys = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
      for (const day of dayKeys) {
        if (!(day in changedHours)) continue;
        const cur = (currentHours as Record<string, unknown> | null)?.[day] ?? null;
        const snap = (prevSnap as Record<string, unknown> | null)?.[day] ?? null;
        if (JSON.stringify(cur) !== JSON.stringify(snap)) {
          throw new SafeConfirmError(
            "stale_hours",
            `Hours changed since this proposal was created (conflict on ${day.toUpperCase()}). Please review current hours and request a new change.`
          );
        }
      }
      if (params.changedTodayTag) {
        const curTag =
          typeof (currentHours as Record<string, unknown> | null)?.today_tag === "string"
            ? ((currentHours as Record<string, unknown>).today_tag as string).trim()
            : null;
        const snapTag = params.changedTodayTag.from;
        if ((curTag || null) !== (snapTag || null)) {
          throw new SafeConfirmError(
            "stale_hours",
            "Hours changed since this proposal was created (today tag conflict). Please review current hours and request a new change."
          );
        }
      }

      // Merge: start from current live hours, overlay changed days and tag
      const merged: ContentHours = {
        ...((currentHours || {}) as ContentHours),
      };
      for (const day of dayKeys) {
        if (day in changedHours) {
          (merged as Record<string, unknown>)[day] = changedHours[day];
        }
      }
      if (params.changedTodayTag) {
        merged.today_tag = params.changedTodayTag.to;
      } else if (merged.today_tag && !params.changedTodayTag && prevSnap && "today_tag" in prevSnap) {
        // no change to tag requested
      }

      const result = await saveOperationalHoursWithClient(
        { organizerId, hours: merged },
        admin
      );
      if (!result.success) {
        if (result.code === "validation_error") {
          throw new SafeConfirmError("validation_error", "Opening hours are invalid.");
        }
        if (result.code === "not_found") {
          throw new SafeConfirmError("no_website", "Create your website first to set opening hours.");
        }
        throw new Error("Failed to save opening hours.");
      }
      executionResult = {
        hoursSummary: typeof params.summary === "string" ? params.summary : null,
        hoursSource: result.data.hoursSource,
        hasDraftHours: result.data.hasDraftHours,
      };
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

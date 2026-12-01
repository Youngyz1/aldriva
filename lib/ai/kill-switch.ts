/**
 * lib/ai/kill-switch.ts
 *
 * Database-backed AI kill switch (commit 14a). Two independent rows can
 * apply to any one request: a global row (organizer_id IS NULL) and an
 * organizer-specific row. Both are fetched with two separate, exact-match
 * queries rather than a single `.or()`-based query — this is a tiny control
 * table (a handful of rows expected total), so "fetch exactly what applies,
 * twice" is simpler and avoids building any raw PostgREST filter string out
 * of organizerId.
 *
 * Fail-closed throughout: any thrown error, any Supabase `error` result, any
 * non-array `data`, or any row whose shape does not match its own query
 * (organizer_id mismatch) or whose mode is not exactly "writes"/"all" is
 * treated as the most restrictive outcome ("all") rather than skipped or
 * ignored. "all" always wins over "writes" regardless of which row carries it.
 */

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { resolveAiLocale } from "@/lib/ai/locale";
import { t } from "@/lib/ai/messages";

export type KillSwitchMode = "all" | "writes";

export interface KillSwitchState {
  blocked: KillSwitchMode | null;
}

interface KillSwitchRow {
  organizer_id: string | null;
  mode: string;
}

function isKillSwitchRowArray(value: unknown): value is KillSwitchRow[] {
  return Array.isArray(value);
}

/**
 * Looks up whether the AI assistant is globally or organizer-specifically
 * disabled/writes-paused. Never throws — any failure collapses to the most
 * restrictive result, "all".
 */
export async function getKillSwitchState(organizerId: string): Promise<KillSwitchState> {
  let admin: ReturnType<typeof createSupabaseAdmin>;
  try {
    admin = createSupabaseAdmin();
  } catch {
    return { blocked: "all" };
  }

  let globalRows: unknown;
  try {
    const { data, error } = await admin
      .from("ai_kill_switches")
      .select("organizer_id, mode")
      .is("organizer_id", null);
    if (error) return { blocked: "all" };
    globalRows = data;
  } catch {
    return { blocked: "all" };
  }

  let orgRows: unknown;
  try {
    const { data, error } = await admin
      .from("ai_kill_switches")
      .select("organizer_id, mode")
      .eq("organizer_id", organizerId);
    if (error) return { blocked: "all" };
    orgRows = data;
  } catch {
    return { blocked: "all" };
  }

  if (!isKillSwitchRowArray(globalRows) || !isKillSwitchRowArray(orgRows)) {
    return { blocked: "all" };
  }

  let blocked: KillSwitchMode | null = null;

  for (const row of globalRows) {
    // A null/undefined/non-object row (or one missing either field) cannot be
    // read as organizer_id/mode without throwing -- check the shape itself
    // first and treat anything that fails it as the most restrictive outcome,
    // same as every other malformed-row case. Never skip it.
    if (!row || typeof row !== "object") return { blocked: "all" };
    // Malformed: a row returned by the organizer_id-IS-NULL query must itself
    // have a null organizer_id. Never skip it — treat the mismatch as the
    // most restrictive outcome instead.
    if (row.organizer_id !== null) return { blocked: "all" };
    if (row.mode !== "all" && row.mode !== "writes") return { blocked: "all" };
    if (row.mode === "all") return { blocked: "all" };
    blocked = "writes";
  }

  for (const row of orgRows) {
    if (!row || typeof row !== "object") return { blocked: "all" };
    if (row.organizer_id !== organizerId) return { blocked: "all" };
    if (row.mode !== "all" && row.mode !== "writes") return { blocked: "all" };
    if (row.mode === "all") return { blocked: "all" };
    blocked = "writes";
  }

  return { blocked };
}

/**
 * Dedicated error type so callers (the model tool-call loop, specifically)
 * can detect a kill-switch block and return its exact text verbatim, instead
 * of treating it like any other tool failure and feeding it to the model to
 * paraphrase.
 */
export class AiWritesBlockedError extends Error {
  mode: KillSwitchMode;
  constructor(message: string, mode: KillSwitchMode) {
    super(message);
    this.name = "AiWritesBlockedError";
    this.mode = mode;
  }
}

/**
 * Shared writes gate. Called by all five write actions (immediately after
 * their own role check, before any field validation or DB access) and by
 * confirmActionProposalAction. Both "all" and "writes" block a write;
 * only "all" blocks chat/reads (checked separately, see
 * organizer-assistant-engine.ts's own "all"-only gate).
 */
export async function assertWritesAllowed(ctx: { tenantId: string; userId: string }): Promise<void> {
  const { blocked } = await getKillSwitchState(ctx.tenantId);
  if (blocked === "all" || blocked === "writes") {
    const locale = await resolveAiLocale(ctx.userId);
    throw new AiWritesBlockedError(
      t(blocked === "all" ? "ai_disabled" : "ai_writes_paused", locale),
      blocked
    );
  }
}

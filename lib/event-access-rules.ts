/**
 * lib/event-access-rules.ts
 *
 * Pure allow-list access rules for events.
 * Anything not explicitly allowed is denied.
 */

export interface EventAccessRecord {
  id: string;
  status?: string | null;
  visibility?: string | null;
  kind?: string | null;
  deleted_at?: string | null;
  user_id?: string | null;
}

export interface EventAccessDecision {
  allowed: boolean;
  isPublic: boolean;
}

/**
 * Pure allow-list check for whether an event is publicly readable.
 * Only approved, public-visibility, public-kind, non-deleted events are public.
 * Unknown statuses, visibility values, or kinds are denied.
 */
export function isPubliclyReadableEvent(
  event: EventAccessRecord | null | undefined
): boolean {
  if (!event) return false;
  return (
    event.status === "approved" &&
    event.visibility === "public" &&
    (event.kind ?? "public") === "public" &&
    event.deleted_at == null
  );
}

/**
 * Pure allow-list check given pre-resolved caller flags.
 * Exported for deterministic unit testing without Next.js request context.
 */
export function evaluateEventAccess(
  event: EventAccessRecord | null | undefined,
  actor: {
    userId: string | null;
    isAdmin: boolean;
    hasTeamAccess: boolean;
  }
): EventAccessDecision {
  if (!event) {
    return { allowed: false, isPublic: false };
  }

  if (isPubliclyReadableEvent(event)) {
    return { allowed: true, isPublic: true };
  }

  if (!actor.userId) {
    return { allowed: false, isPublic: false };
  }

  if (event.user_id && event.user_id === actor.userId) {
    return { allowed: true, isPublic: false };
  }

  if (actor.isAdmin || actor.hasTeamAccess) {
    return { allowed: true, isPublic: false };
  }

  return { allowed: false, isPublic: false };
}

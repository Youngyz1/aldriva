/**
 * lib/event-access.ts
 *
 * Server-side allow-list access checks for events and event seat maps.
 * Anything not explicitly allowed is denied.
 */
import "server-only";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import { EVENT_TEAM_ROLES_MANAGE, hasEventOrOrganizerAccess } from "@/lib/event-auth";
import {
  evaluateEventAccess,
  isPubliclyReadableEvent,
  type EventAccessDecision,
  type EventAccessRecord,
} from "@/lib/event-access-rules";

export {
  evaluateEventAccess,
  isPubliclyReadableEvent,
  type EventAccessDecision,
  type EventAccessRecord,
};

/**
 * Server-side authorization check for reading an event's seat map / details.
 * Verifies user session, active admin status, owner, or active team/entity
 * membership before any private/unpublished data is returned.
 */
export async function checkEventReadAccess(
  event: EventAccessRecord | null | undefined
): Promise<EventAccessDecision> {
  if (!event) {
    return { allowed: false, isPublic: false };
  }

  if (isPubliclyReadableEvent(event)) {
    return { allowed: true, isPublic: true };
  }

  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    return { allowed: false, isPublic: false };
  }

  if (event.user_id && event.user_id === user.id) {
    return { allowed: true, isPublic: false };
  }

  const [admin, hasTeamAccess] = await Promise.all([
    isAdmin().catch(() => false),
    hasEventOrOrganizerAccess(
      user.id,
      event.id,
      EVENT_TEAM_ROLES_MANAGE,
      ENTITY_ROLES_ALL
    ).catch(() => false),
  ]);

  return evaluateEventAccess(event, {
    userId: user.id,
    isAdmin: admin,
    hasTeamAccess,
  });
}

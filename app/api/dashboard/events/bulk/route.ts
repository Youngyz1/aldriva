import { NextRequest, NextResponse } from 'next/server';
import { isAdmin } from '@/lib/auth';
import { getDashboardApiContext } from '@/lib/dashboard-api';
import { supabaseAdmin } from '@/lib/dashboard-context';
import { deleteEventsWithoutPaymentRecords } from '@/lib/dashboard-delete';
import { decideDashboardEventAccess } from '@/lib/dashboard-event-access';
import { ENTITY_ROLES_CONTENT_WRITE, ENTITY_ROLES_MANAGE } from '@/lib/entity-auth';

export async function POST(req: NextRequest) {
  const auth = await getDashboardApiContext();
  if (!auth.ok) return auth.response;

  const body = (await req.json()) as { ids?: string[]; action?: string };
  const ids = body.ids ?? [];
  const action = body.action ?? '';

  if (ids.length === 0) {
    return NextResponse.json({ error: 'No items selected.' }, { status: 400 });
  }

  // publish/unpublish are status toggles (content-write); delete needs the
  // higher manage tier — checked per-action, not once for the whole route,
  // since the two tiers differ.
  const requiredRoles = action === 'delete' ? ENTITY_ROLES_MANAGE : ENTITY_ROLES_CONTENT_WRITE;

  const { data: candidates } = await supabaseAdmin
    .from('events')
    .select('id, organizer_id, user_id, status, kind')
    .in('id', ids);

  const decisions = (candidates ?? []).map((event) => ({
    event,
    access: decideDashboardEventAccess(event, {
      userId: auth.ctx.userId,
      organizerIds: auth.ctx.organizerIds,
      organizerRoles: auth.ctx.organizerRoles,
      requiredRoles,
      allowPersonalOwner: action === 'delete',
    }),
  }));
  const ownedEvents = decisions.filter((d) => d.access === 'allowed').map((d) => d.event);
  const ownedIds = ownedEvents.map((e) => e.id);

  if (ownedIds.length === 0) {
    if (decisions.some((d) => d.access === 'forbidden')) {
      return NextResponse.json(
        { error: 'You do not have permission to delete this event.' },
        { status: 403 }
      );
    }
    return NextResponse.json({ error: 'No matching events.' }, { status: 404 });
  }

  const platformAdmin = await isAdmin().catch(() => false);

  if (action === 'delete') {
    try {
      const result = await deleteEventsWithoutPaymentRecords(ownedIds);
      if (result.blocked) {
        return NextResponse.json({ error: result.message }, { status: 409 });
      }
      return NextResponse.json({
        success: true,
        count: ownedIds.length,
        updated: ownedIds.length,
        skipped: 0,
      });
    } catch (error) {
      console.error("[dashboard/events/bulk]", error);
      return NextResponse.json({ error: 'Unable to delete events.' }, { status: 500 });
    }
  } else if (action === 'publish') {
    // Non-admins may only move 'draft' public events to 'pending' (review);
    // approved, pending, rejected, and invitation events stay unchanged.
    // Only active platform admins can set 'approved'.
    const nextStatus = platformAdmin ? 'approved' : 'pending';
    const eligibleIds = ownedEvents
      .filter((e) => e.kind !== 'invitation' && (platformAdmin || e.status === 'draft'))
      .map((e) => e.id);
    const skipped = ownedIds.length - eligibleIds.length;

    if (eligibleIds.length > 0) {
      let query = supabaseAdmin
        .from('events')
        .update({ status: nextStatus })
        .in('id', eligibleIds)
        .neq('kind', 'invitation');
      if (!platformAdmin) {
        query = query.eq('status', 'draft');
      }
      const { error } = await query;
      if (error) {
        console.error("[dashboard/events/bulk]", error);
        return NextResponse.json({ error: 'Unable to publish events.' }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      count: eligibleIds.length,
      updated: eligibleIds.length,
      skipped,
      status: nextStatus,
    });
  } else if (action === 'unpublish') {
    const eligibleIds = ownedEvents
      .filter((e) => e.kind !== 'invitation' && (platformAdmin || e.status !== 'rejected'))
      .map((e) => e.id);
    const skipped = ownedIds.length - eligibleIds.length;

    if (eligibleIds.length > 0) {
      let query = supabaseAdmin
        .from('events')
        .update({ status: 'draft' })
        .in('id', eligibleIds)
        .neq('kind', 'invitation');
      if (!platformAdmin) {
        query = query.neq('status', 'rejected');
      }
      const { error } = await query;
      if (error) {
        console.error("[dashboard/events/bulk]", error);
        return NextResponse.json({ error: 'Unable to unpublish events.' }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      count: eligibleIds.length,
      updated: eligibleIds.length,
      skipped,
      status: 'draft',
    });
  } else {
    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 });
  }
}

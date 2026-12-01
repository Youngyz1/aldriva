import { NextRequest, NextResponse } from 'next/server';
import { isAdmin } from '@/lib/auth';
import { getDashboardApiContext } from '@/lib/dashboard-api';
import { getDashboardEventDetail } from '@/lib/dashboard-data';
import { supabaseAdmin } from '@/lib/dashboard-context';
import { deleteEventsWithoutPaymentRecords } from '@/lib/dashboard-delete';
import { decideDashboardEventAccess } from '@/lib/dashboard-event-access';
import { ENTITY_ROLES_CONTENT_WRITE, ENTITY_ROLES_MANAGE } from '@/lib/entity-auth';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, context: RouteContext) {
  const auth = await getDashboardApiContext();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const event = await getDashboardEventDetail(auth.ctx.userId, auth.ctx.organizerIds, id);
  if (!event) {
    return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
  }

  return NextResponse.json({ event });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await getDashboardApiContext();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const { data: existing } = await supabaseAdmin
    .from('events')
    .select('id, organizer_id, status, kind')
    .eq('id', id)
    .in('organizer_id', auth.ctx.organizerIds)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
  }

  const role = auth.ctx.organizerRoles[existing.organizer_id];
  if (!role || !ENTITY_ROLES_CONTENT_WRITE.includes(role)) {
    return NextResponse.json({ error: 'You do not have permission to edit this event.' }, { status: 403 });
  }

  const platformAdmin = await isAdmin().catch(() => false);
  const updates: Record<string, string> = {};

  if (body.status !== undefined) {
    if (typeof body.status !== 'string') {
      return NextResponse.json({ error: 'Invalid status value.' }, { status: 400 });
    }
    const requestedStatus = body.status;

    if (existing.kind === 'invitation') {
      if (requestedStatus !== 'draft') {
        return NextResponse.json({ error: 'Invitation events cannot change to this status here.' }, { status: 403 });
      }
    } else if (!platformAdmin) {
      if (existing.status === 'rejected') {
        return NextResponse.json({ error: 'Rejected events cannot change status.' }, { status: 403 });
      }
      if (requestedStatus !== 'draft' && requestedStatus !== 'pending') {
        return NextResponse.json({ error: 'Only platform admins can approve or reject events.' }, { status: 403 });
      }
    } else if (!['draft', 'pending', 'approved', 'rejected'].includes(requestedStatus)) {
      return NextResponse.json({ error: 'Invalid status value.' }, { status: 400 });
    }

    updates.status = requestedStatus;
  }

  if (body.visibility !== undefined) {
    if (body.visibility !== 'public' && body.visibility !== 'private') {
      return NextResponse.json({ error: 'Invalid visibility value.' }, { status: 400 });
    }
    if (existing.kind === 'invitation' && body.visibility !== 'private') {
      return NextResponse.json({ error: 'Invitation events must remain private.' }, { status: 403 });
    }
    updates.visibility = body.visibility;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update.' }, { status: 400 });
  }

  const { error } = await supabaseAdmin.from('events').update(updates).eq('id', id);
  if (error) {
    console.error("[dashboard/events/[id]]", error);
    return NextResponse.json({ error: 'Unable to update event.' }, { status: 500 });
  }

  const event = await getDashboardEventDetail(auth.ctx.userId, auth.ctx.organizerIds, id);
  return NextResponse.json({ event });
}

export async function DELETE(_req: NextRequest, context: RouteContext) {
  const auth = await getDashboardApiContext();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const { data: existing } = await supabaseAdmin
    .from('events')
    .select('id, organizer_id, user_id')
    .eq('id', id)
    .maybeSingle();

  const access = existing
    ? decideDashboardEventAccess(existing, {
        userId: auth.ctx.userId,
        organizerIds: auth.ctx.organizerIds,
        organizerRoles: auth.ctx.organizerRoles,
        requiredRoles: ENTITY_ROLES_MANAGE,
        allowPersonalOwner: true,
      })
    : 'not_found';

  if (access === 'not_found') {
    return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
  }
  if (access === 'forbidden') {
    return NextResponse.json({ error: 'You do not have permission to delete this event.' }, { status: 403 });
  }

  try {
    const result = await deleteEventsWithoutPaymentRecords([id]);
    if (result.blocked) {
      return NextResponse.json({ error: result.message }, { status: 409 });
    }
  } catch (error) {
    console.error("[dashboard/events/[id]]", error);
    return NextResponse.json({ error: 'Unable to delete event.' }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}

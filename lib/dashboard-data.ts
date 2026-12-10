/**
 * lib/dashboard-data.ts
 * Data aggregation for dashboard management APIs — scoped to user's organizers.
 */

import { supabaseAdmin } from '@/lib/dashboard-context';
import { COUNTED_DONATION_STATUSES } from '@/lib/fundraiser-dashboard';
import { calculateFundraisingPercentage } from '@/lib/fundraising-progress';
import { aggregateMajorAmountsByCurrency, normalizeCurrency, parseMajorToMinor, sumMajorAmountsByCurrency } from '@/lib/currency.mjs';
import {
  getDateRangeStart,
  slugify,
  toCsv,
  type DateFilter,
} from '@/lib/admin-query';
import type {
  DashboardAttendeeDetail,
  DashboardAttendeeRow,
  DashboardAttendeeStats,
  DashboardDonationDetail,
  DashboardDonationRow,
  DashboardDonationStats,
  DashboardEventDetail,
  DashboardEventRow,
  DashboardEventStats,
  DashboardFundraiserDetail,
  DashboardFundraiserRow,
  DashboardFundraiserStats,
  DashboardOrganizerDetail,
  DashboardOrganizerRow,
  DashboardOrganizerStats,
  PaginatedResult,
} from '@/types/dashboard-management';

function compareRaisedDescending(
  left: { currency: string; raised: string; title: string },
  right: { currency: string; raised: string; title: string }
) {
  const currencyOrder = left.currency.localeCompare(right.currency);
  if (currencyOrder) return currencyOrder;
  const leftMinor = parseMajorToMinor(left.raised, left.currency) ?? BigInt(0);
  const rightMinor = parseMajorToMinor(right.raised, right.currency) ?? BigInt(0);
  return leftMinor === rightMinor ? left.title.localeCompare(right.title) : leftMinor > rightMinor ? -1 : 1;
}

function compareDonationAmounts(
  left: { amount: string; currency: string },
  right: { amount: string; currency: string },
  direction: 'asc' | 'desc'
) {
  const currencyOrder = left.currency.localeCompare(right.currency);
  if (currencyOrder) return currencyOrder;
  const leftMinor = parseMajorToMinor(left.amount, left.currency) ?? BigInt(0);
  const rightMinor = parseMajorToMinor(right.amount, right.currency) ?? BigInt(0);
  if (leftMinor === rightMinor) return 0;
  return (leftMinor < rightMinor ? -1 : 1) * (direction === 'asc' ? 1 : -1);
}

type DashboardEventRecord = {
  id: string;
  title: string;
  slug: string | null;
  event_date: string | null;
  status: string | null;
  visibility: string | null;
  kind: string | null;
  created_at: string;
  organizer_id: string | null;
  user_id: string | null;
};

type EventTeamRole = 'event_manager' | 'ticket_scanner';

const DASHBOARD_EVENT_COLUMNS =
  'id, title, slug, event_date, status, visibility, kind, created_at, organizer_id, user_id';

function paginate<T>(items: T[], page: number, perPage: number): PaginatedResult<T, never> & { items: T[] } {
  const total = items.length;
  const total_pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(page, 1), total_pages);
  const offset = (safePage - 1) * perPage;
  return {
    items: items.slice(offset, offset + perPage),
    stats: {} as never,
    total,
    page: safePage,
    per_page: perPage,
    total_pages,
  };
}

async function getEventTicketMap(eventIds: string[]) {
  const ticketMap: Record<string, { count: number; revenue: number }> = {};
  if (eventIds.length === 0) return ticketMap;

  const { data: orders } = await supabaseAdmin
    .from('ticket_orders')
    .select('event_id, quantity, total_amount')
    .eq('status', 'valid')
    .in('event_id', eventIds);

  for (const order of orders ?? []) {
    const prev = ticketMap[order.event_id] ?? { count: 0, revenue: 0 };
    ticketMap[order.event_id] = {
      count: prev.count + Number(order.quantity ?? 1),
      revenue: prev.revenue + Number(order.total_amount ?? 0),
    };
  }
  return ticketMap;
}

function matchesSearch(query: string, ...fields: (string | null | undefined)[]) {
  const q = query.toLowerCase().trim();
  if (!q) return true;
  return fields.some((f) => (f ?? '').toLowerCase().includes(q));
}

export async function queryDashboardEvents(params: {
  userId?: string;
  organizerIds: string[];
  search?: string;
  status?: string;
  visibility?: string;
  kind?: string;
  date?: DateFilter;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<DashboardEventRow, DashboardEventStats>> {
  const {
    userId,
    organizerIds,
    search = '',
    status = 'all',
    visibility = 'all',
    kind = 'all',
    date = 'all',
    sort = 'newest',
    page = 1,
    perPage = 25,
  } = params;

  const emptyStats: DashboardEventStats = {
    total: 0,
    published: 0,
    draft: 0,
    tickets_sold: 0,
    revenue: 0,
  };

  const dateStart = getDateRangeStart(date);

  let organizerEventsQuery = supabaseAdmin
    .from('events')
    .select(DASHBOARD_EVENT_COLUMNS);

  if (dateStart) organizerEventsQuery = organizerEventsQuery.gte('created_at', dateStart);

  const organizerEventsPromise =
    organizerIds.length > 0
      ? organizerEventsQuery.in('organizer_id', organizerIds)
      : Promise.resolve({ data: [] as DashboardEventRecord[], error: null });

  let userEventsQuery = supabaseAdmin
    .from('events')
    .select(DASHBOARD_EVENT_COLUMNS);

  if (dateStart) userEventsQuery = userEventsQuery.gte('created_at', dateStart);

  const userEventsPromise = userId
    ? userEventsQuery.eq('user_id', userId)
    : Promise.resolve({ data: [] as DashboardEventRecord[], error: null });

  const membershipsPromise = userId
    ? supabaseAdmin
        .from('event_team_members')
        .select('event_id, role')
        .eq('user_id', userId)
        .eq('status', 'active')
    : Promise.resolve({ data: [] as { event_id: string; role: EventTeamRole }[], error: null });

  const [organizerEventsRes, membershipsRes, userEventsRes] = await Promise.all([
    organizerEventsPromise,
    membershipsPromise,
    userEventsPromise,
  ]);

  if (organizerEventsRes.error) throw new Error(organizerEventsRes.error.message);
  if (membershipsRes.error) throw new Error(membershipsRes.error.message);
  if (userEventsRes.error) throw new Error(userEventsRes.error.message);

  const teamEventRoleMap = new Map<string, EventTeamRole>();
  for (const m of membershipsRes.data ?? []) {
    if (m.event_id && m.role) {
      teamEventRoleMap.set(m.event_id, m.role as EventTeamRole);
    }
  }

  const organizerEvents = (organizerEventsRes.data ?? []) as DashboardEventRecord[];
  const userEvents = (userEventsRes.data ?? []) as DashboardEventRecord[];
  const knownEventIds = new Set([
    ...organizerEvents.map((ev) => ev.id),
    ...userEvents.map((ev) => ev.id),
  ]);
  const teamOnlyEventIds = Array.from(teamEventRoleMap.keys()).filter((id) => !knownEventIds.has(id));

  let teamEvents: DashboardEventRecord[] = [];
  if (teamOnlyEventIds.length > 0) {
    let teamEventsQuery = supabaseAdmin
      .from('events')
      .select(DASHBOARD_EVENT_COLUMNS)
      .in('id', teamOnlyEventIds);

    if (dateStart) teamEventsQuery = teamEventsQuery.gte('created_at', dateStart);

    const { data, error } = await teamEventsQuery;
    if (error) throw new Error(error.message);
    teamEvents = (data ?? []) as DashboardEventRecord[];
  }

  if (organizerEvents.length === 0 && userEvents.length === 0 && teamEvents.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  // Deduplicate events by id (prevents duplicate rows if user is owner, organizer, and/or team member)
  const eventMap = new Map<string, DashboardEventRecord>();
  for (const ev of [...organizerEvents, ...userEvents, ...teamEvents]) {
    if (!eventMap.has(ev.id)) {
      eventMap.set(ev.id, ev);
    }
  }

  const uniqueEvents = Array.from(eventMap.values());
  const eventIds = uniqueEvents.map((e) => e.id);
  const ticketMap = await getEventTicketMap(eventIds);

  // Invitation-page presence per event (drives "Draft invitation" labels
  // and the convert-to-invitation action).
  const { data: pageRows } = await supabaseAdmin
    .from('event_invitation_pages')
    .select('event_id')
    .in('event_id', eventIds.length > 0 ? eventIds : ['00000000-0000-0000-0000-000000000000']);
  const pageEventIds = new Set((pageRows ?? []).map((r) => (r as { event_id: string }).event_id));

  const organizerIdSet = new Set(organizerIds);

  let rows: DashboardEventRow[] = uniqueEvents.map((ev) => {
    const tickets = ticketMap[ev.id] ?? { count: 0, revenue: 0 };
    const isOwner =
      (ev.organizer_id !== null && organizerIdSet.has(ev.organizer_id)) ||
      (userId !== undefined && ev.user_id === userId);
    const staffRole = teamEventRoleMap.get(ev.id);
    const userRole = isOwner ? 'owner' : staffRole;

    return {
      id: ev.id,
      title: ev.title,
      slug: ev.slug,
      event_date: ev.event_date,
      status: (ev.status ?? 'approved') as DashboardEventRow['status'],
      visibility: ev.visibility ?? 'public',
      kind: (ev.kind ?? 'public') as DashboardEventRow['kind'],
      has_invitation_page: pageEventIds.has(ev.id),
      ticket_count: tickets.count,
      revenue: tickets.revenue,
      created_at: ev.created_at,
      user_role: userRole,
      is_staff: !isOwner && staffRole !== undefined,
    };
  });

  if (status === 'published') rows = rows.filter((r) => r.status === 'approved');
  else if (status === 'draft') rows = rows.filter((r) => r.status === 'pending' || r.status === 'draft');
  else if (status !== 'all') rows = rows.filter((r) => r.status === status);

  if (visibility !== 'all') rows = rows.filter((r) => r.visibility === visibility);

  if (kind !== 'all') rows = rows.filter((r) => r.kind === kind);

  if (search) {
    rows = rows.filter((r) => matchesSearch(search, r.title, r.slug ?? ''));
  }

  const stats: DashboardEventStats = {
    total: rows.length,
    published: rows.filter((r) => r.status === 'approved').length,
    draft: rows.filter((r) => r.status === 'pending' || r.status === 'draft').length,
    tickets_sold: rows.reduce((s, r) => s + r.ticket_count, 0),
    revenue: rows.reduce((s, r) => s + r.revenue, 0),
  };

  switch (sort) {
    case 'oldest':
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      break;
    case 'alphabetical':
      rows.sort((a, b) => a.title.localeCompare(b.title));
      break;
    case 'most_tickets':
      rows.sort((a, b) => b.ticket_count - a.ticket_count || a.title.localeCompare(b.title));
      break;
    case 'most_revenue':
      rows.sort((a, b) => b.revenue - a.revenue || a.title.localeCompare(b.title));
      break;
    case 'event_date':
      rows.sort(
        (a, b) =>
          new Date(a.event_date ?? 0).getTime() - new Date(b.event_date ?? 0).getTime()
      );
      break;
    case 'newest':
    default:
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  const paged = paginate(rows, page, perPage);
  return { ...paged, stats };
}

export async function getDashboardEventDetail(
  userId: string,
  organizerIds: string[],
  eventId: string
): Promise<DashboardEventDetail | null> {
  const { data: ev } = await supabaseAdmin
    .from('events')
    .select('id, title, slug, event_date, status, visibility, kind, created_at, category, city, description, organizer_id, user_id, organizers(name)')
    .eq('id', eventId)
    .maybeSingle();

  if (!ev) return null;

  const isOwner = organizerIds.includes(ev.organizer_id) || ev.user_id === userId;
  let staffRole: EventTeamRole | undefined;

  if (!isOwner) {
    const { data: membership } = await supabaseAdmin
      .from('event_team_members')
      .select('role')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    staffRole = membership?.role as EventTeamRole | undefined;
    if (!staffRole) return null;
  }

  const ticketMap = await getEventTicketMap([ev.id]);
  const tickets = ticketMap[ev.id] ?? { count: 0, revenue: 0 };
  const org = Array.isArray(ev.organizers) ? ev.organizers[0] : ev.organizers;
  const { data: pageRow } = await supabaseAdmin
    .from('event_invitation_pages')
    .select('event_id')
    .eq('event_id', ev.id)
    .maybeSingle();

  return {
    id: ev.id,
    title: ev.title,
    slug: ev.slug,
    event_date: ev.event_date,
    status: (ev.status ?? 'approved') as DashboardEventRow['status'],
    visibility: ev.visibility ?? 'public',
    kind: ((ev as { kind?: string | null }).kind ?? 'public') as DashboardEventRow['kind'],
    has_invitation_page: !!pageRow,
    ticket_count: tickets.count,
    revenue: tickets.revenue,
    created_at: ev.created_at,
    user_role: isOwner ? 'owner' : staffRole,
    is_staff: !isOwner && staffRole !== undefined,
    category: ev.category,
    city: ev.city,
    description: ev.description,
    organizer_name: (org as { name?: string } | null)?.name ?? '—',
  };
}

export async function queryDashboardFundraisers(params: {
  userId: string;
  organizerIds: string[];
  search?: string;
  status?: string;
  category?: string;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<DashboardFundraiserRow, DashboardFundraiserStats>> {
  const {
    userId,
    organizerIds,
    search = '',
    status = 'all',
    category = 'all',
    sort = 'newest',
    page = 1,
    perPage = 25,
  } = params;

  // A caller always has a userId — personal fundraisers (organizer_id
  // NULL) are theirs via direct ownership regardless of organizerIds, so
  // there's no "empty organizerIds -> return nothing" short-circuit here
  // the way there is for events/organizers, which have no equivalent
  // personal-ownership path.
  let query = supabaseAdmin
    .from('fundraisers')
    .select('id, title, slug, goal, raised, currency, category, created_at, status');

  query =
    organizerIds.length > 0
      ? query.or(`user_id.eq.${userId},organizer_id.in.(${organizerIds.join(',')})`)
      : query.eq('user_id', userId);

  const { data: fundraisers, error } = await query;

  if (error) throw new Error(error.message);

  const fundraiserIds = (fundraisers ?? []).map((f) => f.id);
  const donorMap: Record<string, number> = {};

  if (fundraiserIds.length > 0) {
    const { data: donations } = await supabaseAdmin
      .from('donations')
      .select('fundraiser_id')
      .in('fundraiser_id', fundraiserIds)
      .in('status', ['succeeded', 'completed']);

    for (const d of donations ?? []) {
      donorMap[d.fundraiser_id] = (donorMap[d.fundraiser_id] ?? 0) + 1;
    }
  }

  let rows: DashboardFundraiserRow[] = (fundraisers ?? []).map((fr) => {
    const currency = normalizeCurrency(fr.currency) ?? 'USD';
    const goal = String(fr.goal ?? '0');
    const raised = String(fr.raised ?? '0');
    const goalMinor = parseMajorToMinor(goal, currency) ?? BigInt(0);
    const raisedMinor = parseMajorToMinor(raised, currency) ?? BigInt(0);
    const progress = calculateFundraisingPercentage(raised, goal);
    const campaignStatus: 'active' | 'completed' = goalMinor > BigInt(0) && raisedMinor >= goalMinor ? 'completed' : 'active';
    return {
      id: fr.id,
      title: fr.title,
      slug: fr.slug,
      category: fr.category ?? null,
      goal,
      raised,
      currency,
      donor_count: donorMap[fr.id] ?? 0,
      progress,
      status: campaignStatus,
      review_status: (fr.status ?? 'published') as DashboardFundraiserRow['review_status'],
      created_at: fr.created_at,
    };
  });

  if (status === 'active') rows = rows.filter((r) => r.status === 'active');
  else if (status === 'completed') rows = rows.filter((r) => r.status === 'completed');
  if (category !== 'all') rows = rows.filter((r) => (r.category ?? '') === category);
  if (search) rows = rows.filter((r) => matchesSearch(search, r.title, r.slug ?? ''));

  const stats: DashboardFundraiserStats = {
    total: rows.length,
    active: rows.filter((r) => r.status === 'active').length,
    completed: rows.filter((r) => r.status === 'completed').length,
    raised_by_currency: sumMajorAmountsByCurrency(rows, 'raised', 'currency'),
    donors: rows.reduce((s, r) => s + r.donor_count, 0),
  };

  switch (sort) {
    case 'oldest':
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      break;
    case 'alphabetical':
      rows.sort((a, b) => a.title.localeCompare(b.title));
      break;
    case 'most_raised':
      rows.sort(compareRaisedDescending);
      break;
    case 'most_donors':
      rows.sort((a, b) => b.donor_count - a.donor_count || a.title.localeCompare(b.title));
      break;
    case 'progress':
      rows.sort((a, b) => b.progress - a.progress || a.title.localeCompare(b.title));
      break;
    case 'newest':
    default:
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  const paged = paginate(rows, page, perPage);
  return { ...paged, stats };
}

export async function getDashboardFundraiserDetail(
  userId: string,
  organizerIds: string[],
  fundraiserId: string
): Promise<DashboardFundraiserDetail | null> {
  let query = supabaseAdmin
    .from('fundraisers')
    .select('id, title, slug, goal, raised, currency, category, status, created_at, story, organizer_id, organizers(name)')
    .eq('id', fundraiserId);

  query =
    organizerIds.length > 0
      ? query.or(`user_id.eq.${userId},organizer_id.in.(${organizerIds.join(',')})`)
      : query.eq('user_id', userId);

  const { data: fr } = await query.maybeSingle();

  if (!fr) return null;

  const [{ count: donorCount }, { count: updateCount }] = await Promise.all([
    supabaseAdmin
      .from('donations')
      .select('id', { count: 'exact', head: true })
      .eq('fundraiser_id', fr.id)
      .in('status', ['succeeded', 'completed']),
    supabaseAdmin
      .from('fundraiser_updates')
      .select('id', { count: 'exact', head: true })
      .eq('fundraiser_id', fr.id),
  ]);

  const currency = normalizeCurrency(fr.currency) ?? 'USD';
  const goal = String(fr.goal ?? '0');
  const raised = String(fr.raised ?? '0');
  const goalMinor = parseMajorToMinor(goal, currency) ?? BigInt(0);
  const raisedMinor = parseMajorToMinor(raised, currency) ?? BigInt(0);
  const progress = calculateFundraisingPercentage(raised, goal);
  const org = Array.isArray(fr.organizers) ? fr.organizers[0] : fr.organizers;

  return {
    id: fr.id,
    title: fr.title,
    slug: fr.slug,
    category: fr.category ?? null,
    goal,
    raised,
    currency,
    donor_count: donorCount ?? 0,
    progress,
    status: goalMinor > BigInt(0) && raisedMinor >= goalMinor ? 'completed' : 'active',
    review_status: ((fr as unknown as { status?: string }).status ?? 'published') as DashboardFundraiserRow['review_status'],
    created_at: fr.created_at,
    short_description: fr.story ? String(fr.story).slice(0, 200) : null,
    story: fr.story,
    organizer_name: (org as { name?: string } | null)?.name ?? '—',
    update_count: updateCount ?? 0,
  };
}

export async function queryDashboardOrganizers(params: {
  organizerIds: string[];
  search?: string;
  status?: string;
  verification?: string;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<DashboardOrganizerRow, DashboardOrganizerStats>> {
  const {
    organizerIds,
    search = '',
    status = 'all',
    verification = 'all',
    sort = 'newest',
    page = 1,
    perPage = 25,
  } = params;

  const emptyStats: DashboardOrganizerStats = {
    total: 0,
    verified: 0,
    pending: 0,
    followers: 0,
    revenue_by_currency: {},
  };

  if (organizerIds.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  const { data: organizers, error } = await supabaseAdmin
    .from('organizers')
    .select('id, name, photo, status, created_at')
    .in('id', organizerIds);

  if (error) throw new Error(error.message);

  const ids = (organizers ?? []).map((o) => o.id);

  const [eventsRes, fundraisersRes, followsRes] = await Promise.all([
    supabaseAdmin.from('events').select('id, organizer_id').in('organizer_id', ids),
    supabaseAdmin.from('fundraisers').select('id, organizer_id, raised, currency').in('organizer_id', ids),
    supabaseAdmin.from('organizer_follows').select('organizer_id').in('organizer_id', ids),
  ]);

  const events = eventsRes.data ?? [];
  const fundraisers = fundraisersRes.data ?? [];
  const follows = followsRes.data ?? [];
  const eventIdToOrg = new Map(events.map((e) => [e.id, e.organizer_id]));
  const allEventIds = events.map((e) => e.id);

  const revenueRowsByOrg = new Map<string, Array<{ amount: number | string; currency: string }>>();
  for (const fr of fundraisers) {
    if (!fr.organizer_id) continue;
    const rows = revenueRowsByOrg.get(fr.organizer_id) ?? [];
    rows.push({ amount: fr.raised ?? '0', currency: fr.currency || 'USD' });
    revenueRowsByOrg.set(fr.organizer_id, rows);
  }

  if (allEventIds.length > 0) {
    const { data: orders } = await supabaseAdmin
      .from('ticket_orders')
      .select('event_id, total_amount, currency')
      .eq('status', 'valid')
      .in('event_id', allEventIds);

    for (const order of orders ?? []) {
      const orgId = eventIdToOrg.get(order.event_id);
      if (!orgId) continue;
      const rows = revenueRowsByOrg.get(orgId) ?? [];
      rows.push({ amount: order.total_amount ?? '0', currency: order.currency || 'USD' });
      revenueRowsByOrg.set(orgId, rows);
    }
  }

  let rows: DashboardOrganizerRow[] = (organizers ?? []).map((org) => ({
    id: org.id,
    name: org.name,
    slug: slugify(org.name),
    photo: org.photo,
    status: org.status ?? 'pending',
    follower_count: follows.filter((f) => f.organizer_id === org.id).length,
    event_count: events.filter((e) => e.organizer_id === org.id).length,
    fundraiser_count: fundraisers.filter((f) => f.organizer_id === org.id).length,
    revenue_by_currency: sumMajorAmountsByCurrency(revenueRowsByOrg.get(org.id) ?? []),
    created_at: org.created_at,
  }));

  if (status !== 'all') rows = rows.filter((r) => r.status === status);
  if (verification === 'verified') rows = rows.filter((r) => r.status === 'verified');
  else if (verification === 'pending') rows = rows.filter((r) => r.status === 'pending');
  if (search) rows = rows.filter((r) => matchesSearch(search, r.name, r.id, r.slug));

  const stats: DashboardOrganizerStats = {
    total: rows.length,
    verified: rows.filter((r) => r.status === 'verified').length,
    pending: rows.filter((r) => r.status === 'pending').length,
    followers: rows.reduce((s, r) => s + r.follower_count, 0),
    revenue_by_currency: sumMajorAmountsByCurrency(rows.flatMap((row) =>
      Object.entries(row.revenue_by_currency).map(([currency, amount]) => ({ currency, amount }))
    )),
  };

  switch (sort) {
    case 'oldest':
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      break;
    case 'alphabetical':
      rows.sort((a, b) => a.name.localeCompare(b.name));
      break;
    case 'most_followers':
      rows.sort((a, b) => b.follower_count - a.follower_count || a.name.localeCompare(b.name));
      break;
    case 'most_events':
      rows.sort((a, b) => b.event_count - a.event_count || a.name.localeCompare(b.name));
      break;
    case 'most_revenue':
      rows.sort((a, b) =>
        Object.keys(a.revenue_by_currency).sort().join(',').localeCompare(Object.keys(b.revenue_by_currency).sort().join(',')) ||
        a.name.localeCompare(b.name)
      );
      break;
    case 'newest':
    default:
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  const paged = paginate(rows, page, perPage);
  return { ...paged, stats };
}

export async function getDashboardOrganizerDetail(
  organizerIds: string[],
  orgId: string
): Promise<DashboardOrganizerDetail | null> {
  if (!organizerIds.includes(orgId)) return null;

  const result = await queryDashboardOrganizers({
    organizerIds: [orgId],
    page: 1,
    perPage: 1,
  });
  const row = result.items[0];
  if (!row) return null;

  const { data: org } = await supabaseAdmin
    .from('organizers')
    .select('bio, website, visibility')
    .eq('id', orgId)
    .maybeSingle();

  return {
    ...row,
    bio: org?.bio ?? null,
    website: org?.website ?? null,
    visibility: org?.visibility ?? 'public',
  };
}

export async function queryDashboardDonations(params: {
  organizerIds?: string[];
  userId?: string;
  mode?: 'personal' | 'organizer';
  search?: string;
  campaign?: string;
  status?: string;
  date?: DateFilter;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<DashboardDonationRow, DashboardDonationStats>> {
  const {
    organizerIds = [],
    userId,
    mode = organizerIds.length > 0 ? 'organizer' : 'personal',
    search = '',
    campaign = 'all',
    status = 'all',
    date = 'all',
    sort = 'newest',
    page = 1,
    perPage = 25,
  } = params;

  const emptyStats: DashboardDonationStats = {
    amounts_by_currency: {},
    donations: 0,
  };

  const dateStart = getDateRangeStart(date);

  // Personal mode: donations made by the current user
  if (mode === 'personal' || (organizerIds.length === 0 && userId)) {
    if (!userId) {
      return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
    }

    let personalQuery = supabaseAdmin
      .from('donations')
      .select('id, fundraiser_id, donor_name, donor_email, amount, currency, status, created_at, fundraisers(id, title, slug, currency)')
      .eq('user_id', userId);

    if (dateStart) personalQuery = personalQuery.gte('created_at', dateStart);

    const { data: donations, error } = await personalQuery;
    if (error) throw new Error(error.message);

    let rows: DashboardDonationRow[] = (donations ?? []).map((d: any) => {
      const fr = Array.isArray(d.fundraisers) ? d.fundraisers[0] : d.fundraisers;
      return {
        id: d.id,
        donor_name: d.donor_name || 'Me',
        donor_email: d.donor_email || '',
        campaign_id: d.fundraiser_id,
        campaign_title: fr?.title ?? '—',
        campaign_slug: fr?.slug ?? null,
        amount: String(d.amount ?? '0'),
        currency: String(d.currency || fr?.currency || 'USD').toUpperCase(),
        status: d.status ?? 'succeeded',
        created_at: d.created_at,
      };
    });

    if (campaign !== 'all') rows = rows.filter((r) => r.campaign_id === campaign);
    if (status !== 'all') rows = rows.filter((r) => r.status === status);
    if (search) {
      rows = rows.filter((r) =>
        matchesSearch(search, r.donor_name, r.donor_email, r.campaign_title)
      );
    }

    const succeeded = rows.filter((r) => (COUNTED_DONATION_STATUSES as readonly string[]).includes(r.status));
    const stats: DashboardDonationStats = {
      amounts_by_currency: aggregateMajorAmountsByCurrency(succeeded, 'amount', 'currency'),
      donations: rows.length,
    };

    switch (sort) {
      case 'oldest':
        rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        break;
      case 'amount_high':
        rows.sort((a, b) => compareDonationAmounts(a, b, 'desc'));
        break;
      case 'amount_low':
        rows.sort((a, b) => compareDonationAmounts(a, b, 'asc'));
        break;
      case 'newest':
      default:
        rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    }

    const paged = paginate(rows, page, perPage);
    return { ...paged, stats };
  }

  // Organizer mode: donations received across managed organizers
  if (organizerIds.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  const { data: fundraisers } = await supabaseAdmin
    .from('fundraisers')
    .select('id, title, slug, currency')
    .in('organizer_id', organizerIds);

  const frMap = Object.fromEntries((fundraisers ?? []).map((f) => [f.id, f]));
  const fundraiserIds = Object.keys(frMap);
  if (fundraiserIds.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  let donationQuery = supabaseAdmin
    .from('donations')
    .select('id, fundraiser_id, donor_name, donor_email, amount, currency, status, created_at')
    .in('fundraiser_id', fundraiserIds);

  if (dateStart) donationQuery = donationQuery.gte('created_at', dateStart);

  const { data: donations, error } = await donationQuery;
  if (error) throw new Error(error.message);

  let rows: DashboardDonationRow[] = (donations ?? []).map((d) => {
    const fr = frMap[d.fundraiser_id];
    return {
      id: d.id,
      donor_name: d.donor_name || 'Anonymous',
      donor_email: d.donor_email || '',
      campaign_id: d.fundraiser_id,
      campaign_title: fr?.title ?? '—',
      campaign_slug: fr?.slug ?? null,
      amount: String(d.amount ?? '0'),
      currency: String(d.currency || fr?.currency || 'USD').toUpperCase(),
      status: d.status ?? 'succeeded',
      created_at: d.created_at,
    };
  });

  if (campaign !== 'all') rows = rows.filter((r) => r.campaign_id === campaign);
  if (status !== 'all') rows = rows.filter((r) => r.status === status);
  if (search) {
    rows = rows.filter((r) =>
      matchesSearch(search, r.donor_name, r.donor_email, r.campaign_title)
    );
  }

  const succeeded = rows.filter((r) => (COUNTED_DONATION_STATUSES as readonly string[]).includes(r.status));
  const stats: DashboardDonationStats = {
    amounts_by_currency: aggregateMajorAmountsByCurrency(succeeded, 'amount', 'currency'),
    donations: rows.length,
  };

  switch (sort) {
    case 'oldest':
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      break;
    case 'amount_high':
      rows.sort((a, b) => compareDonationAmounts(a, b, 'desc'));
      break;
    case 'amount_low':
      rows.sort((a, b) => compareDonationAmounts(a, b, 'asc'));
      break;
    case 'newest':
    default:
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  const paged = paginate(rows, page, perPage);
  return { ...paged, stats };
}

export async function getDashboardDonationDetail(
  organizerIds: string[],
  donationId: string
): Promise<DashboardDonationDetail | null> {
  const { data: d } = await supabaseAdmin
    .from('donations')
    .select('id, fundraiser_id, donor_name, donor_email, amount, currency, status, created_at, message, fundraisers(title, slug, organizer_id, currency)')
    .eq('id', donationId)
    .maybeSingle();

  if (!d) return null;
  const fr = Array.isArray(d.fundraisers) ? d.fundraisers[0] : d.fundraisers;
  const orgId = (fr as { organizer_id?: string } | null)?.organizer_id;
  if (!orgId || !organizerIds.includes(orgId)) return null;

  return {
    id: d.id,
    donor_name: d.donor_name || 'Anonymous',
    donor_email: d.donor_email || '',
    campaign_id: d.fundraiser_id,
    campaign_title: (fr as { title?: string } | null)?.title ?? '—',
    campaign_slug: (fr as { slug?: string | null } | null)?.slug ?? null,
    amount: String(d.amount ?? '0'),
    currency: String(d.currency || (fr as { currency?: string } | null)?.currency || 'USD').toUpperCase(),
    status: d.status ?? 'succeeded',
    created_at: d.created_at,
    message: d.message ?? null,
  };
}

export async function queryDashboardAttendees(params: {
  organizerIds: string[];
  search?: string;
  event?: string;
  status?: string;
  date?: DateFilter;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<PaginatedResult<DashboardAttendeeRow, DashboardAttendeeStats>> {
  const {
    organizerIds,
    search = '',
    event: eventFilter = 'all',
    status = 'all',
    date = 'all',
    sort = 'newest',
    page = 1,
    perPage = 25,
  } = params;

  const emptyStats: DashboardAttendeeStats = {
    total_attendees: 0,
    tickets_sold: 0,
    revenue: 0,
    checked_in: 0,
  };

  if (organizerIds.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  const { data: events } = await supabaseAdmin
    .from('events')
    .select('id, title')
    .in('organizer_id', organizerIds);

  const eventMap = Object.fromEntries((events ?? []).map((e) => [e.id, e.title as string]));
  const eventIds = Object.keys(eventMap);
  if (eventIds.length === 0) {
    return { items: [], stats: emptyStats, total: 0, page: 1, per_page: perPage, total_pages: 1 };
  }

  const dateStart = getDateRangeStart(date);
  let orderQuery = supabaseAdmin
    .from('ticket_orders')
    .select('id, event_id, buyer_name, buyer_email, quantity, total_amount, status, created_at, qr_code')
    .in('event_id', eventIds);

  if (dateStart) orderQuery = orderQuery.gte('created_at', dateStart);

  const { data: orders, error } = await orderQuery;
  if (error) throw new Error(error.message);

  let rows: DashboardAttendeeRow[] = (orders ?? []).map((o) => ({
    id: o.id,
    attendee_name: o.buyer_name || 'Guest',
    email: o.buyer_email || '',
    event_id: o.event_id,
    event_title: eventMap[o.event_id] ?? '—',
    quantity: Number(o.quantity ?? 1),
    paid: Number(o.total_amount ?? 0),
    status: o.status ?? 'valid',
    created_at: o.created_at,
    qr_code: o.qr_code,
  }));

  if (eventFilter !== 'all') rows = rows.filter((r) => r.event_id === eventFilter);
  if (status !== 'all') rows = rows.filter((r) => r.status === status);
  if (search) {
    rows = rows.filter((r) => matchesSearch(search, r.attendee_name, r.email, r.event_title));
  }

  const stats: DashboardAttendeeStats = {
    total_attendees: rows.length,
    tickets_sold: rows.reduce((s, r) => s + r.quantity, 0),
    revenue: rows.reduce((s, r) => s + r.paid, 0),
    checked_in: rows.filter((r) => r.status === 'used').length,
  };

  switch (sort) {
    case 'oldest':
      rows.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      break;
    case 'amount_high':
      rows.sort((a, b) => b.paid - a.paid);
      break;
    case 'name':
      rows.sort((a, b) => a.attendee_name.localeCompare(b.attendee_name));
      break;
    case 'newest':
    default:
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  const paged = paginate(rows, page, perPage);
  return { ...paged, stats };
}

export async function getDashboardAttendeeDetail(
  organizerIds: string[],
  orderId: string
): Promise<DashboardAttendeeDetail | null> {
  const { data: o } = await supabaseAdmin
    .from('ticket_orders')
    .select('id, event_id, buyer_name, buyer_email, quantity, total_amount, status, created_at, qr_code, seat_label, checked_in_at, events(title, slug, organizer_id)')
    .eq('id', orderId)
    .maybeSingle();

  if (!o) return null;
  const ev = Array.isArray(o.events) ? o.events[0] : o.events;
  const orgId = (ev as { organizer_id?: string } | null)?.organizer_id;
  if (!orgId || !organizerIds.includes(orgId)) return null;

  return {
    id: o.id,
    attendee_name: o.buyer_name || 'Guest',
    email: o.buyer_email || '',
    event_id: o.event_id,
    event_title: (ev as { title?: string } | null)?.title ?? '—',
    event_slug: (ev as { slug?: string | null } | null)?.slug ?? null,
    quantity: Number(o.quantity ?? 1),
    paid: Number(o.total_amount ?? 0),
    status: o.status ?? 'valid',
    created_at: o.created_at,
    qr_code: o.qr_code,
    seat_label: o.seat_label ?? null,
    checked_in_at: o.checked_in_at ?? null,
  };
}

export function exportEventsCsv(rows: DashboardEventRow[]) {
  return toCsv(
    rows.map((r) => ({
      title: r.title,
      date: r.event_date,
      status: r.status,
      visibility: r.visibility,
      tickets: r.ticket_count,
      revenue: r.revenue,
    })),
    ['title', 'date', 'status', 'visibility', 'tickets', 'revenue']
  );
}

export function exportFundraisersCsv(rows: DashboardFundraiserRow[]) {
  return toCsv(
    rows.map((r) => ({
      campaign: r.title,
      category: r.category || 'Other',
      raised: r.raised,
      goal: r.goal,
      currency: r.currency,
      progress: `${r.progress}%`,
      donors: r.donor_count,
      status: r.status,
    })),
    ['campaign', 'category', 'raised', 'goal', 'currency', 'progress', 'donors', 'status']
  );
}

export function exportOrganizersCsv(rows: DashboardOrganizerRow[]) {
  return toCsv(
    rows.map((r) => ({
      name: r.name,
      followers: r.follower_count,
      events: r.event_count,
      fundraisers: r.fundraiser_count,
      revenue_by_currency: JSON.stringify(r.revenue_by_currency),
      status: r.status,
    })),
    ['name', 'followers', 'events', 'fundraisers', 'revenue_by_currency', 'status']
  );
}

export function exportDonationsCsv(rows: DashboardDonationRow[]) {
  return toCsv(
    rows.map((r) => {
      const name = (r.donor_name ?? "").trim();
      const isAnonymous = !name || name.toLowerCase() === 'anonymous';
      return {
        donor: isAnonymous ? 'Anonymous' : name,
        email: isAnonymous ? '' : r.donor_email,
        campaign: r.campaign_title,
        amount: r.amount,
        currency: r.currency,
        status: r.status,
        date: r.created_at,
      };
    }),
    ['donor', 'email', 'campaign', 'amount', 'currency', 'status', 'date']
  );
}

export function exportAttendeesCsv(rows: DashboardAttendeeRow[]) {
  return toCsv(
    rows.map((r) => ({
      attendee: r.attendee_name,
      email: r.email,
      event: r.event_title,
      quantity: r.quantity,
      paid: r.paid,
      status: r.status,
      date: r.created_at,
    })),
    ['attendee', 'email', 'event', 'quantity', 'paid', 'status', 'date']
  );
}

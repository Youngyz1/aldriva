import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { checkEventReadAccess } from "@/lib/event-access";
import {
  resolveEffectiveSeatPrice,
  normalizeSeatAvailability,
  SectionDefinition,
  TicketTypeSummary,
} from "@/lib/seating";
import { reserveSeatsAtomic } from "@/lib/seating-server";

const supabaseAdmin = createSupabaseAdmin();

const NOT_FOUND_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function sanitizeSections(raw: unknown): SectionDefinition[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s): s is Record<string, unknown> => s != null && typeof s === "object")
    .map((s) => ({
      name: typeof s.name === "string" ? s.name : "",
      ...(typeof s.color === "string" ? { color: s.color } : {}),
      ...(s.ticket_type_id === null || typeof s.ticket_type_id === "string"
        ? { ticket_type_id: s.ticket_type_id }
        : {}),
      ...(s.default_price === null || typeof s.default_price === "number"
        ? { default_price: s.default_price }
        : {}),
      ...(typeof s.rows === "number" ? { rows: s.rows } : {}),
      ...(typeof s.seatsPerRow === "number" ? { seatsPerRow: s.seatsPerRow } : {}),
      ...(typeof s.x === "number" ? { x: s.x } : {}),
      ...(typeof s.y === "number" ? { y: s.y } : {}),
    }));
}

function sanitizeVenueObjects(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((o): o is Record<string, unknown> => o != null && typeof o === "object")
    .map((o) => ({
      id: typeof o.id === "string" ? o.id : "",
      type: typeof o.type === "string" ? o.type : "",
      name: typeof o.name === "string" ? o.name : "",
      x: typeof o.x === "number" ? o.x : 0,
      y: typeof o.y === "number" ? o.y : 0,
      width: typeof o.width === "number" ? o.width : 0,
      height: typeof o.height === "number" ? o.height : 0,
      ...(typeof o.rotation === "number" ? { rotation: o.rotation } : {}),
      ...(typeof o.label === "string" ? { label: o.label } : {}),
      ...(typeof o.color === "string" ? { color: o.color } : {}),
      ...(o.capacity === null || typeof o.capacity === "number" ? { capacity: o.capacity } : {}),
      ...(o.table_number === null || typeof o.table_number === "string"
        ? { table_number: o.table_number }
        : {}),
      ...(o.table_name === null || typeof o.table_name === "string"
        ? { table_name: o.table_name }
        : {}),
      ...(o.table_capacity === null || typeof o.table_capacity === "number"
        ? { table_capacity: o.table_capacity }
        : {}),
      ...(o.table_shape === "round" || o.table_shape === "rect"
        ? { table_shape: o.table_shape }
        : {}),
      ...(o.ticket_type_id === null || typeof o.ticket_type_id === "string"
        ? { ticket_type_id: o.ticket_type_id }
        : {}),
      ...(o.price === null || typeof o.price === "number" ? { price: o.price } : {}),
    }));
}

// GET /api/seats?event_id=XXX — get published layout, venue objects, and spatial seat availability
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get("event_id");

  if (!eventId) {
    return NextResponse.json({ error: "event_id required" }, { status: 400, headers: NOT_FOUND_HEADERS });
  }

  // 0. Verify event exists and caller is authorized to read its seat map.
  // Denied and nonexistent events return the exact same 404 response.
  const { data: event } = await supabaseAdmin
    .from("events")
    .select("id, status, visibility, kind, deleted_at, user_id")
    .eq("id", eventId)
    .maybeSingle();

  const access = await checkEventReadAccess(event);
  if (!access.allowed) {
    return NextResponse.json({ error: "Not found" }, { status: 404, headers: NOT_FOUND_HEADERS });
  }

  // 1. Fetch layout
  const { data: layout } = await supabaseAdmin
    .from("venue_layouts")
    .select(
      "id, name, sections, venue_objects, canvas_width, canvas_height, is_published, version"
    )
    .eq("event_id", eventId)
    .maybeSingle();

  if (!layout) {
    return NextResponse.json({ layout: null, seats: [], ticket_types: [] });
  }

  // 2. Fetch ticket types
  const { data: ticketTypes } = await supabaseAdmin
    .from("tickets")
    .select("id, event_id, name, price, quantity")
    .eq("event_id", eventId)
    .order("price", { ascending: true });

  // 3. Fetch seats
  const { data: seats } = await supabaseAdmin
    .from("seats")
    .select(
      "id, section, row_label, seat_number, table_number, table_name, table_capacity, is_vip, is_accessible, status, reserved_until, price_override, ticket_id, ticket_type_id, assigned_invitation_id, x, y, width, height, rotation, object_type"
    )
    .eq("layout_id", layout.id)
    .order("section")
    .order("row_label")
    .order("seat_number");

  const sectionsList = sanitizeSections(layout.sections);
  const safeLayout = {
    id: layout.id,
    name: layout.name,
    sections: sectionsList,
    venue_objects: sanitizeVenueObjects(layout.venue_objects),
    canvas_width: layout.canvas_width,
    canvas_height: layout.canvas_height,
    is_published: layout.is_published,
    version: layout.version,
  };

  const ticketTypesList: TicketTypeSummary[] = (ticketTypes || []).map((t) => ({
    id: t.id,
    event_id: t.event_id,
    name: t.name,
    price: t.price,
    quantity: t.quantity,
  }));

  // Compute effective price for each seat, and normalize expired holds to
  // "available" (raw status preserved in status_raw; reserved_until kept).
  // The hold RPC remains the commit authority; this only aligns what both
  // pickers display.
  const now = Date.now();
  const enrichedSeats = (seats || []).map((s) => {
    const effectivePrice = resolveEffectiveSeatPrice(
      s,
      sectionsList,
      ticketTypesList,
      ticketTypesList[0]?.price ?? 0
    );

    const normalized = normalizeSeatAvailability(s, now);

    return {
      id: normalized.id,
      section: normalized.section,
      row_label: normalized.row_label,
      seat_number: normalized.seat_number,
      table_number: normalized.table_number,
      table_name: normalized.table_name,
      table_capacity: normalized.table_capacity,
      is_vip: normalized.is_vip,
      is_accessible: normalized.is_accessible,
      status: normalized.status,
      status_raw: normalized.status_raw,
      reserved_until: normalized.reserved_until,
      price_override: normalized.price_override,
      ticket_id: normalized.ticket_id,
      ticket_type_id: normalized.ticket_type_id,
      x: normalized.x,
      y: normalized.y,
      width: normalized.width,
      height: normalized.height,
      rotation: normalized.rotation,
      object_type: normalized.object_type,
      is_held_for_guest: s.assigned_invitation_id != null,
      effective_price: effectivePrice,
    };
  });

  return NextResponse.json(
    {
      layout: safeLayout,
      seats: enrichedSeats,
      ticket_types: ticketTypesList,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

// POST /api/seats — atomic temporary seat reservation for ticket checkout
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const seatIds = body.seatIds as string[] | undefined;
    const holdDurationMinutes = (body.holdDurationMinutes as number) || 5;

    if (!seatIds || !Array.isArray(seatIds) || seatIds.length === 0) {
      return NextResponse.json({ error: "seatIds array is required" }, { status: 400 });
    }

    // Atomic hold reservation with FOR UPDATE row locks
    const result = await reserveSeatsAtomic(seatIds, holdDurationMinutes);

    if (!result.success) {
      if (result.error && result.error !== "Some seats are no longer available.") {
        console.error("[seats]", result.error);
      }
      return NextResponse.json(
        {
          error: "Some seats are no longer available.",
          unavailableIds: result.unavailable_ids || [],
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      reservedUntil: result.reserved_until,
    });
  } catch (err: unknown) {
    console.error("[seats]", err);
    return NextResponse.json({ error: "Could not load seats. Please try again." }, { status: 500 });
  }
}

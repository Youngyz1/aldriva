import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getEntityRole, ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { sendOrganizerMessageAction } from "@/lib/actions/organizer-ai";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: organizerId } = await params;

  // 1. Auth check
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 2. Tenant membership check
  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) {
    return NextResponse.json(
      { error: "Forbidden: user has no membership in this organization" },
      { status: 403 }
    );
  }

  // 3. Rate limiting (20 req / 60s per user+org)
  const rateLimitKey = `${user.id}:${organizerId}`;
  const rateLimitResponse = await enforceRateLimit(request, "organizerAiChat", rateLimitKey);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  // 4. Parse payload
  let body: { message?: string; conversationId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { message, conversationId } = body;
  if (!message || typeof message !== "string" || !message.trim()) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }

  // 5. Execute turn
  const result = await sendOrganizerMessageAction(organizerId, message.trim(), conversationId);
  if (!result.ok) {
    return NextResponse.json({ error: result.error || "Turn execution failed" }, { status: 400 });
  }

  return NextResponse.json({
    success: true,
    text: result.text,
    proposal: result.proposal,
    conversationId: result.conversationId,
  });
}

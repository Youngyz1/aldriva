import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth";
import { requireTenantContext } from "@/lib/tenant-context";
import { getEntityRole, ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import { getPendingProposalsAction } from "@/lib/actions/organizer-ai";
import { loadOrganizerCapabilities } from "@/lib/ai/organizer-tools";
import { loadLiveBusinessSettings } from "@/lib/ai/organizer-knowledge";
import { extractFirstName } from "@/lib/ai/chat-ui-helpers";
import OrganizerAiChat from "@/components/dashboard/ai/OrganizerAiChat";
import { ActionProposalData } from "@/components/dashboard/ai/ActionProposalCard";

interface OrganizerAiPageProps {
  params: Promise<{ id: string }>;
}

export default async function OrganizerAiPage({ params }: OrganizerAiPageProps) {
  const { id: organizerId } = await params;

  // 1. Authenticate user
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=/dashboard/org/${organizerId}/ai`);
  }

  // 2. Validate tenant access
  try {
    await requireTenantContext(user.id, organizerId, ENTITY_ROLES_ALL);
  } catch {
    notFound();
  }

  const role = await getEntityRole(user.id, organizerId);
  if (!role || !ENTITY_ROLES_ALL.includes(role)) {
    notFound();
  }

  const locale = await getLocale();
  const rawName =
    (user.user_metadata?.display_name as string | undefined) ||
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    null;
  const firstName = extractFirstName(rawName);

  // 3. Load active pending proposals, tenant capabilities, and live settings
  const [pendingRows, capabilities, liveSettings] = await Promise.all([
    getPendingProposalsAction(organizerId),
    loadOrganizerCapabilities(organizerId),
    loadLiveBusinessSettings(organizerId),
  ]);

  const pendingProposals: ActionProposalData[] = (pendingRows || []).map((row: any) => ({
    proposalId: row.id,
    actionType: row.action_type,
    title: row.title,
    description: row.description,
    parameters: (row.parameters as Record<string, unknown>) || {},
    requiredRole: row.required_role || "manager",
    status: row.status,
    expiresAt: row.expires_at,
  }));

  return (
    <OrganizerAiChat
      orgId={organizerId}
      initialProposals={pendingProposals}
      capabilities={capabilities}
      locale={locale}
      firstName={firstName}
      businessName={liveSettings?.name ?? null}
    />
  );
}

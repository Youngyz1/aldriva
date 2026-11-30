import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth";
import { requireTenantContext } from "@/lib/tenant-context";
import { getEntityRole, ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import { getPendingProposalsAction } from "@/lib/actions/organizer-ai";
import { loadOrganizerCapabilities } from "@/lib/ai/organizer-tools";
import {
  loadBusinessProfile,
  loadKnowledgeNotes,
  loadLiveBusinessSettings,
} from "@/lib/ai/organizer-knowledge";
import OrganizerAiTabs from "@/components/dashboard/ai/OrganizerAiTabs";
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

  const canEdit = ["owner", "admin", "manager"].includes(role);
  const locale = await getLocale();

  // 3. Load active pending proposals, tenant capabilities, business profile, knowledge notes, and live settings
  const [pendingRows, capabilities, profile, notes, liveSettings] = await Promise.all([
    getPendingProposalsAction(organizerId),
    loadOrganizerCapabilities(organizerId),
    loadBusinessProfile(organizerId),
    loadKnowledgeNotes(organizerId),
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
    <div className="space-y-4 p-6">
      {/* Permanent page surface rule: heading and description directly on page background */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
          AI Business Assistant
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          Discuss metrics, inspect orders, review fleet & catalog, manage business knowledge, and review proposed changes.
        </p>
      </div>

      {/* Main Tabs Interface: Assistant Chat + Knowledge Base */}
      <OrganizerAiTabs
        orgId={organizerId}
        initialProposals={pendingProposals}
        capabilities={capabilities}
        initialProfile={profile}
        initialNotes={notes}
        initialLiveSettings={liveSettings}
        canEdit={canEdit}
        locale={locale}
      />
    </div>
  );
}

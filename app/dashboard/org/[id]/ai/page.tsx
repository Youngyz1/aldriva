import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { requireTenantContext } from "@/lib/tenant-context";
import { getEntityRole, ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import { getPendingProposalsAction } from "@/lib/actions/organizer-ai";
import { loadOrganizerCapabilities } from "@/lib/ai/organizer-tools";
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

  // 3. Load active pending proposals and tenant capabilities
  const [pendingRows, capabilities] = await Promise.all([
    getPendingProposalsAction(organizerId),
    loadOrganizerCapabilities(organizerId),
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
          Discuss metrics, inspect orders, check catalog availability, draft promotions, and review proposed store changes.
        </p>
      </div>

      {/* Main AI Chat Interface */}
      <OrganizerAiChat
        orgId={organizerId}
        initialProposals={pendingProposals}
        capabilities={capabilities}
      />
    </div>
  );
}

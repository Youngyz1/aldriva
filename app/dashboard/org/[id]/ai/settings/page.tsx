import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getLocale } from "next-intl/server";
import { IconArrowLeft } from "@tabler/icons-react";
import { getCurrentUser } from "@/lib/auth";
import { requireTenantContext } from "@/lib/tenant-context";
import { getEntityRole, ENTITY_ROLES_ALL } from "@/lib/entity-auth";
import {
  loadBusinessProfile,
  loadKnowledgeNotes,
  loadLiveBusinessSettings,
} from "@/lib/ai/organizer-knowledge";
import { KT, resolveKtLocale } from "@/lib/ai/knowledge-tab-strings";
import KnowledgeTab from "@/components/dashboard/ai/KnowledgeTab";

interface AiSettingsPageProps {
  params: Promise<{ id: string }>;
}

export default async function AiSettingsPage({ params }: AiSettingsPageProps) {
  const { id: organizerId } = await params;

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=/dashboard/org/${organizerId}/ai/settings`);
  }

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
  const ktLocale = resolveKtLocale(await getLocale());
  const t = KT[ktLocale];

  const [profile, notes, liveSettings] = await Promise.all([
    loadBusinessProfile(organizerId),
    loadKnowledgeNotes(organizerId),
    loadLiveBusinessSettings(organizerId),
  ]);

  return (
    <div className="space-y-4 p-6">
      <div className="space-y-2">
        <Link
          href={`/dashboard/org/${organizerId}/ai`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <IconArrowLeft className="h-4 w-4" />
          {t.backToAssistant}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {t.settingsPageTitle}
        </h1>
      </div>

      <KnowledgeTab
        orgId={organizerId}
        initialProfile={profile}
        initialNotes={notes}
        initialLiveSettings={liveSettings}
        canEdit={canEdit}
        locale={ktLocale}
      />
    </div>
  );
}

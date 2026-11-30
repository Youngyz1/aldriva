"use client";

import { useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { IconMessageChatbot, IconBook } from "@tabler/icons-react";
import OrganizerAiChat, { OrganizerAiChatCapabilities } from "./OrganizerAiChat";
import KnowledgeTab from "./KnowledgeTab";
import { ActionProposalData } from "./ActionProposalCard";
import {
  BusinessProfile,
  KnowledgeNote,
  LiveBusinessSettings,
} from "@/lib/ai/organizer-knowledge-shared";

interface OrganizerAiTabsProps {
  orgId: string;
  initialProposals: ActionProposalData[];
  capabilities: OrganizerAiChatCapabilities | null;
  initialProfile: BusinessProfile | null;
  initialNotes: KnowledgeNote[];
  initialLiveSettings?: LiveBusinessSettings | null;
  canEdit: boolean;
  locale?: string;
}

export default function OrganizerAiTabs({
  orgId,
  initialProposals,
  capabilities,
  initialProfile,
  initialNotes,
  initialLiveSettings = null,
  canEdit,
  locale = "en",
}: OrganizerAiTabsProps) {
  const [activeTab, setActiveTab] = useState<string>("chat");

  return (
    <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
      <TabsList className="border-b border-zinc-200">
        <TabsTrigger value="chat" className="gap-2">
          <IconMessageChatbot className="h-4 w-4" />
          Assistant
        </TabsTrigger>
        <TabsTrigger value="knowledge" className="gap-2">
          <IconBook className="h-4 w-4" />
          Knowledge
        </TabsTrigger>
      </TabsList>

      <TabsContent value="chat" className="space-y-4">
        <OrganizerAiChat
          orgId={orgId}
          initialProposals={initialProposals}
          capabilities={capabilities}
        />
      </TabsContent>

      <TabsContent value="knowledge" className="space-y-4">
        <KnowledgeTab
          orgId={orgId}
          initialProfile={initialProfile}
          initialNotes={initialNotes}
          initialLiveSettings={initialLiveSettings}
          canEdit={canEdit}
          locale={locale}
          showSettingsLink
        />
      </TabsContent>
    </Tabs>
  );
}

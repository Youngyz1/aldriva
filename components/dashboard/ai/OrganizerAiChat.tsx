"use client";

import { useState, useRef, useEffect } from "react";
import {
  IconSend,
  IconSparkles,
  IconChartBar,
  IconBuildingStore,
  IconTag,
  IconEdit,
  IconUser,
  IconLoader2,
  IconCar,
  IconCalendar,
} from "@tabler/icons-react";
import ActionProposalCard, { ActionProposalData } from "./ActionProposalCard";
import { sendOrganizerMessageAction } from "@/lib/actions/organizer-ai";
import {
  shouldShowAskFirstButtons,
  getAskFirstButtonLabels,
  type AskFirstKind,
} from "@/lib/ai/ask-first-buttons";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  proposal?: ActionProposalData | null;
  /** Commit 15b: additional proposals beyond the first, when one owner
   * message contained several statements and 2+ were confirmed via the
   * ask-first LIST flow. Strictly additive -- `proposal` keeps its exact
   * existing meaning (the first/only one), rendered the same way below. */
  additionalProposals?: ActionProposalData[] | null;
  /** Commit 15d-2: set only when this message IS a fresh ask-first prompt,
   * threaded straight from SendMessageResult.askFirstKind/askFirstLocale.
   * Undefined/null on every other message. */
  askFirstKind?: AskFirstKind | null;
  askFirstLocale?: "en" | "fr" | null;
  createdAt: Date;
}

export interface OrganizerAiChatCapabilities {
  hasRentals?: boolean;
  hasMenu?: boolean;
  hasProducts?: boolean;
  hasServices?: boolean;
}

interface OrganizerAiChatProps {
  orgId: string;
  initialProposals?: ActionProposalData[];
  capabilities?: OrganizerAiChatCapabilities | null;
}

export default function OrganizerAiChat({
  orgId,
  initialProposals = [],
  capabilities = null,
}: OrganizerAiChatProps) {
  const quickActions = (() => {
    // 1. Rental business: Fleet Summary, Upcoming Bookings, Draft Announcement
    if (capabilities?.hasRentals) {
      return [
        {
          label: "Fleet Summary",
          prompt: "Give me an operational summary of our fleet: how many total vehicles do we have, how many are available, in use, and in maintenance?",
          icon: IconCar,
        },
        {
          label: "Upcoming Bookings",
          prompt: "What are our upcoming confirmed and active vehicle rental bookings?",
          icon: IconCalendar,
        },
        {
          label: "Draft Announcement",
          prompt: "Draft a friendly announcement to our customers about upcoming weekend vehicle availability.",
          icon: IconEdit,
        },
      ];
    }

    // 2. Restaurant business: orders, menu, promo
    if (capabilities?.hasMenu) {
      return [
        {
          label: "Recent Orders",
          prompt: "What are our latest recent orders and their current status?",
          icon: IconBuildingStore,
        },
        {
          label: "Search Menu",
          prompt: "Search our menu items and tell me what is currently available or sold out.",
          icon: IconBuildingStore,
        },
        {
          label: "Propose 10% Promo",
          prompt: "Create a 10% promo code with code SAVE10 for our store.",
          icon: IconTag,
        },
      ];
    }

    // 3. Store business: orders, promo
    if (capabilities?.hasProducts) {
      return [
        {
          label: "Recent Orders",
          prompt: "What are our latest recent orders and their current status?",
          icon: IconBuildingStore,
        },
        {
          label: "Propose 10% Promo",
          prompt: "Create a 10% promo code with code SAVE10 for our store.",
          icon: IconTag,
        },
      ];
    }

    // Default general fallback
    return [
      {
        label: "Business Summary",
        prompt: "Give me an overview summary of our business metrics, catalog, and orders.",
        icon: IconChartBar,
      },
      {
        label: "Recent Orders",
        prompt: "What are our latest recent orders and their current status?",
        icon: IconBuildingStore,
      },
      {
        label: "Draft Announcement",
        prompt: "Draft a friendly announcement to our customers about upcoming weekend specials.",
        icon: IconEdit,
      },
    ];
  })();

  const welcomeText = (() => {
    if (capabilities?.hasRentals) {
      return "Hello! I am your Aldriva Business Assistant. I can help you check fleet availability, view upcoming rental bookings, and compose announcements. How can I help you today?";
    }
    if (capabilities?.hasMenu) {
      return "Hello! I am your Aldriva Business Assistant. I can help you check orders, review menu items, toggle sold-out availability, draft promo codes, and compose announcements. How can I help you today?";
    }
    if (capabilities?.hasProducts) {
      return "Hello! I am your Aldriva Business Assistant. I can help you check orders, draft promo codes, and compose announcements. How can I help you today?";
    }
    return "Hello! I am your Aldriva Business Assistant. I can help you check orders, review catalog items, draft announcements, and answer business questions. How can I help you today?";
  })();

  const placeholderText = capabilities?.hasRentals
    ? "Ask about fleet status, upcoming rental bookings, or draft announcements..."
    : capabilities?.hasMenu
    ? "Ask about orders, menus, sold-out items, promo codes, or draft copy..."
    : capabilities?.hasProducts
    ? "Ask about orders, promo codes, or draft copy..."
    : "Ask about orders, catalog availability, or draft copy...";

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome-1",
      role: "assistant",
      content: welcomeText,
      createdAt: new Date(),
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  // Commit 15d-2: message ids whose ask-first buttons have already been
  // clicked once. The ref is the actual click guard (read/written
  // synchronously, immune to React's async state batching -- a second,
  // fast click on the same prompt sees its own id already present and is
  // a no-op); the state copy exists only to re-render the now-disabled
  // buttons. Never mutates a message object directly.
  const resolvedAskFirstIdsRef = useRef<Set<string>>(new Set());
  const [resolvedAskFirstIds, setResolvedAskFirstIds] = useState<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  const handleSubmit = async (textToSend?: string) => {
    const messageText = (textToSend || input).trim();
    if (!messageText || loading) return;

    const userMsgId = `user-${Date.now()}`;
    const newMessages: ChatMessage[] = [
      ...messages,
      {
        id: userMsgId,
        role: "user",
        content: messageText,
        createdAt: new Date(),
      },
    ];

    setMessages(newMessages);
    if (!textToSend) setInput("");
    setLoading(true);

    try {
      const res = await sendOrganizerMessageAction(orgId, messageText, conversationId);
      if (res.ok && res.text) {
        if (res.conversationId && !conversationId) {
          setConversationId(res.conversationId);
        }
        setMessages([
          ...newMessages,
          {
            id: `assistant-${Date.now()}`,
            role: "assistant",
            content: res.text,
            proposal: (res.proposal as ActionProposalData) || null,
            additionalProposals: (res.additionalProposals as ActionProposalData[]) || null,
            askFirstKind: res.askFirstKind || null,
            askFirstLocale: res.askFirstLocale || null,
            createdAt: new Date(),
          },
        ]);
      } else {
        setMessages([
          ...newMessages,
          {
            id: `error-${Date.now()}`,
            role: "assistant",
            content: `⚠️ ${res.error || "Something went wrong while processing your request. Please try again."}`,
            createdAt: new Date(),
          },
        ]);
      }
    } catch (err: unknown) {
      setMessages([
        ...newMessages,
        {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: `⚠️ Error: ${err instanceof Error ? err.message : "Network error"}`,
          createdAt: new Date(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Commit 15d-2: one-tap reply to an ask-first prompt. Sends the exact
  // literal text a typed "yes"/"no" reply would send, through the same
  // handleSubmit -> sendOrganizerMessageAction path -- no new server
  // action, no change to the engine's confirm logic (isNarrowYes/
  // isNarrowNo already accept these words regardless of the prompt's own
  // language). The ref check+write happens before handleSubmit is ever
  // called, so a double-click cannot get two requests in flight.
  const handleAskFirstReply = (messageId: string, reply: "yes" | "no") => {
    if (resolvedAskFirstIdsRef.current.has(messageId)) return;
    resolvedAskFirstIdsRef.current.add(messageId);
    setResolvedAskFirstIds(new Set(resolvedAskFirstIdsRef.current));
    handleSubmit(reply);
  };

  return (
    <div className="flex h-[calc(100vh-14rem)] flex-col rounded-xl border border-zinc-200 bg-white">
      {/* Header bar */}
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-50 text-orange-600">
            <IconSparkles className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-medium text-zinc-900">Organizer AI Assistant</h3>
            <p className="text-xs text-zinc-500">Business insights, catalog assistance & action proposals</p>
          </div>
        </div>
        <div className="text-xs text-zinc-400">Beta</div>
      </div>

      {/* Pending proposals notification banner (if any) */}
      {initialProposals.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <span className="font-semibold">{initialProposals.length} pending proposal(s)</span> await your
          review in this organization.
        </div>
      )}

      {/* Message history */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((m, idx) => (
          <div
            key={m.id}
            className={`flex items-start gap-3 ${
              m.role === "user" ? "flex-row-reverse" : "flex-row"
            }`}
          >
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                m.role === "user"
                  ? "bg-zinc-800 text-white"
                  : "bg-orange-100 text-orange-700"
              }`}
            >
              {m.role === "user" ? <IconUser className="h-4 w-4" /> : <IconSparkles className="h-4 w-4" />}
            </div>

            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                m.role === "user"
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-zinc-50 text-zinc-800"
              }`}
            >
              <div className="whitespace-pre-wrap">{m.content}</div>

              {m.proposal && (
                <ActionProposalCard
                  proposal={m.proposal}
                  orgId={orgId}
                  onResolved={(status) => {
                    if (status === "confirmed") {
                      // Update proposal status in state
                      m.proposal = { ...m.proposal!, status: "confirmed" };
                    }
                  }}
                />
              )}

              {/* Commit 15b: one owner message can produce several proposals
                  (the ask-first LIST flow) -- each renders as its own
                  independent card, keyed by its own proposalId. */}
              {m.additionalProposals?.map((p, pIdx) => (
                <ActionProposalCard
                  key={p.proposalId}
                  proposal={p}
                  orgId={orgId}
                  onResolved={(status) => {
                    if (status === "confirmed" && m.additionalProposals) {
                      m.additionalProposals = m.additionalProposals.map((ap, i) =>
                        i === pIdx ? { ...ap, status: "confirmed" } : ap
                      );
                    }
                  }}
                />
              ))}

              {shouldShowAskFirstButtons({
                askFirstKind: m.askFirstKind,
                isLastMessage: idx === messages.length - 1,
                isRequestInFlight: loading,
                isResolved: resolvedAskFirstIds.has(m.id),
              }) && (
                <div className="mt-2 flex items-center gap-2">
                  {(() => {
                    const labels = getAskFirstButtonLabels(m.askFirstLocale);
                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => handleAskFirstReply(m.id, "yes")}
                          className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-orange-700"
                        >
                          {labels.save}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAskFirstReply(m.id, "no")}
                          className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:border-zinc-400"
                        >
                          {labels.dontSave}
                        </button>
                      </>
                    );
                  })()}
                </div>
              )}

              <div
                className={`mt-1 text-[11px] ${
                  m.role === "user" ? "text-zinc-400 text-right" : "text-zinc-500"
                }`}
              >
                {new Date(m.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-700">
              <IconSparkles className="h-4 w-4" />
            </div>
            <div className="inline-flex items-center gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs text-zinc-600">
              <IconLoader2 className="h-3.5 w-3.5 animate-spin text-orange-600" />
              <span>Analyzing business context & tools...</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts Bar */}
      <div className="border-t border-zinc-100 bg-zinc-50/50 px-4 py-2">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
          <span className="text-[11px] font-medium uppercase text-zinc-400 shrink-0">Quick:</span>
          {quickActions.map((action, i) => (
            <button
              key={i}
              type="button"
              disabled={loading}
              onClick={() => handleSubmit(action.prompt)}
              className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:border-orange-300 hover:text-orange-700 disabled:opacity-50 shrink-0"
            >
              <action.icon className="h-3 w-3 text-zinc-500" />
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="flex items-center gap-2 border-t border-zinc-200 bg-white p-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholderText}
          disabled={loading}
          className="flex-1 rounded-lg border border-zinc-300 px-3.5 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-orange-600 focus:outline-none focus:ring-1 focus:ring-orange-600 disabled:bg-zinc-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-40"
          aria-label="Send message"
        >
          <IconSend className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

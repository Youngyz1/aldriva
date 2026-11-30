"use client";

import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import {
  IconSend,
  IconSparkles,
  IconUser,
  IconLoader2,
  IconArrowLeft,
  IconSettings,
  IconPlayerStop,
  IconInfoCircle,
} from "@tabler/icons-react";
import ActionProposalCard, { ActionProposalData } from "./ActionProposalCard";
import { sendOrganizerMessageAction } from "@/lib/actions/organizer-ai";
import {
  shouldShowAskFirstButtons,
  getAskFirstButtonLabels,
  type AskFirstKind,
} from "@/lib/ai/ask-first-buttons";
import {
  getSuggestionChips,
  resolveChipLocale,
  type SuggestionChip,
  type SuggestionChipCapabilities,
} from "@/lib/ai/suggestion-chips";
import {
  CHAT_UI,
  formatGreeting,
  resolveChatResultOnStop,
} from "@/lib/ai/chat-ui-helpers";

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

export type OrganizerAiChatCapabilities = SuggestionChipCapabilities;

interface OrganizerAiChatProps {
  orgId: string;
  initialProposals?: ActionProposalData[];
  capabilities?: OrganizerAiChatCapabilities | null;
  locale?: string;
  firstName?: string | null;
  businessName?: string | null;
}

export default function OrganizerAiChat({
  orgId,
  initialProposals = [],
  capabilities = null,
  locale = "en",
  firstName = null,
  businessName = null,
}: OrganizerAiChatProps) {
  const chatLocale = resolveChipLocale(locale);
  const t = CHAT_UI[chatLocale];
  const chips = getSuggestionChips(capabilities, chatLocale);
  const greeting = formatGreeting(firstName, chatLocale);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [stoppedNotice, setStoppedNotice] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);

  // Request sequence + synchronous in-flight guard so Stop ignores stale text
  // replies (while still surfacing late proposals) and double-send is impossible.
  const requestSeqRef = useRef(0);
  const inFlightRef = useRef(false);

  // Commit 15d-2: message ids whose ask-first buttons have already been
  // clicked once. The ref is the actual click guard (read/written
  // synchronously, immune to React's async state batching -- a second,
  // fast click on the same prompt sees its own id already present and is
  // a no-op); the state copy exists only to re-render the now-disabled
  // buttons. Never mutates a message object directly.
  const resolvedAskFirstIdsRef = useRef<Set<string>>(new Set());
  const [resolvedAskFirstIds, setResolvedAskFirstIds] = useState<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  const handleStop = () => {
    if (!inFlightRef.current && !loading) return;
    requestSeqRef.current += 1;
    inFlightRef.current = false;
    setLoading(false);
    setStoppedNotice(true);
  };

  const handleSubmit = async (textToSend?: string) => {
    const messageText = (textToSend || input).trim();
    if (!messageText || loading || inFlightRef.current) return;

    inFlightRef.current = true;
    const reqId = ++requestSeqRef.current;
    setStoppedNotice(false);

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
      const isStaleRequest = reqId !== requestSeqRef.current;
      const decision = resolveChatResultOnStop<ActionProposalData>({
        isStaleRequest,
        res: {
          ok: res.ok,
          text: res.text,
          error: res.error,
          conversationId: res.conversationId,
          proposal: (res.proposal as ActionProposalData) || null,
          additionalProposals: (res.additionalProposals as ActionProposalData[]) || null,
        },
      });

      if (decision.conversationIdToKeep) {
        setConversationId((prev) => prev || decision.conversationIdToKeep);
      }

      if (decision.ignoreReply) {
        return;
      }

      if (decision.lateProposalOnly) {
        setMessages((prev) => [
          ...prev,
          {
            id: `assistant-late-${Date.now()}`,
            role: "assistant",
            content: t.lateProposalTitle,
            proposal: decision.proposal,
            additionalProposals: decision.additionalProposals,
            createdAt: new Date(),
          },
        ]);
        return;
      }

      if (res.ok && res.text) {
        setMessages([
          ...newMessages,
          {
            id: `assistant-${Date.now()}`,
            role: "assistant",
            content: res.text,
            proposal: decision.proposal,
            additionalProposals: decision.additionalProposals,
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
            content: `⚠️ ${res.error || t.genericError}`,
            createdAt: new Date(),
          },
        ]);
      }
    } catch (err: unknown) {
      if (reqId !== requestSeqRef.current) return;
      setMessages([
        ...newMessages,
        {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: `⚠️ ${t.networkErrorPrefix} ${err instanceof Error ? err.message : "Network error"}`,
          createdAt: new Date(),
        },
      ]);
    } finally {
      if (reqId === requestSeqRef.current) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  };

  const handleChipClick = (chip: SuggestionChip) => {
    if (loading || inFlightRef.current) return;
    if (chip.mode === "send") {
      handleSubmit(chip.prompt);
    } else {
      setInput(chip.prompt);
      inputRef.current?.focus();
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
    <div className="flex h-[calc(100dvh-12.5rem)] sm:h-[calc(100dvh-13rem)] lg:h-[calc(100dvh-7rem)] min-h-[420px] flex-col rounded-xl border border-border bg-background text-foreground">
      {/* Slim header bar */}
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href={`/dashboard/org/${orgId}`}
            aria-label={t.backLabel}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <IconArrowLeft className="h-4 w-4" />
          </Link>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <IconSparkles className="h-4 w-4" />
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <h1 className="text-sm font-semibold text-foreground shrink-0">
              {t.assistantTitle}
            </h1>
            {businessName && (
              <span className="truncate text-xs text-muted-foreground">
                · {businessName}
              </span>
            )}
          </div>
        </div>

        <Link
          href={`/dashboard/org/${orgId}/ai/settings`}
          aria-label={t.settingsLabel}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        >
          <IconSettings className="h-4 w-4" />
        </Link>
      </div>

      {/* Pending proposals notification banner (if any) */}
      {initialProposals.length > 0 && (
        <div className="border-b border-border bg-muted/50 px-4 py-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{initialProposals.length}</span>{" "}
          {t.pendingProposalsBanner}
        </div>
      )}

      {/* Message history or empty state */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <IconSparkles className="h-5 w-5" />
            </div>
            <h2 className="max-w-md text-lg font-semibold tracking-tight text-foreground">
              {greeting}
            </h2>
            <div className="mt-5 flex max-w-xl flex-wrap items-center justify-center gap-2">
              {chips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handleChipClick(chip)}
                  className="rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground hover:border-primary hover:text-primary disabled:opacity-50 transition-colors"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={m.id}
              className={`flex items-start gap-3 ${
                m.role === "user" ? "flex-row-reverse" : "flex-row"
              }`}
            >
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  m.role === "user"
                    ? "bg-foreground text-background"
                    : "bg-primary/10 text-primary"
                }`}
              >
                {m.role === "user" ? (
                  <IconUser className="h-4 w-4" />
                ) : (
                  <IconSparkles className="h-4 w-4" />
                )}
              </div>

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === "user"
                    ? "bg-foreground text-background"
                    : "border border-border bg-card text-foreground"
                }`}
              >
                <div className="whitespace-pre-wrap">{m.content}</div>

                {m.proposal && (
                  <ActionProposalCard
                    proposal={m.proposal}
                    orgId={orgId}
                    onResolved={(status) => {
                      if (status === "confirmed") {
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
                            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                          >
                            {labels.save}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAskFirstReply(m.id, "no")}
                            className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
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
                    m.role === "user"
                      ? "text-background/70 text-right"
                      : "text-muted-foreground"
                  }`}
                >
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              </div>
            </div>
          ))
        )}

        {loading && (
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <IconSparkles className="h-4 w-4" />
            </div>
            <div className="inline-flex items-center gap-3 rounded-2xl border border-border bg-card px-4 py-2 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-2">
                <IconLoader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                <span>{t.workingLabel}</span>
              </span>
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted transition-colors"
              >
                <IconPlayerStop className="h-3 w-3" />
                {t.stopLabel}
              </button>
            </div>
          </div>
        )}

        {stoppedNotice && !loading && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground px-1">
            <IconInfoCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{t.stoppedNotice}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Pill Input Composer (room reserved in flex layout for future attach/voice controls) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="flex items-center gap-2 border-t border-border bg-background p-3"
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.composerPlaceholder}
          disabled={loading}
          className="min-w-0 flex-1 rounded-full border border-border bg-card px-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 transition-opacity"
          aria-label={t.sendLabel}
        >
          <IconSend className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}

import "server-only";
/**
 * lib/ai/organizer-assistant-engine.ts
 *
 * Core turn execution engine for the Organizer AI Assistant.
 *
 * Capabilities:
 * - Multi-step reasoning loop (up to 3 tool call iterations per turn).
 * - Input guard screening against prompt injection and delimiters.
 * - Strict forbidden action gate (refunds, moving money, deletions, role escalation).
 * - Dynamic tenant AI provider resolution (Gemini/OpenRouter).
 * - Tool execution strictly bound to server-derived TenantToolContext.
 * - Stored action proposals surfaced cleanly as interactive cards.
 * - Output guard post-processing.
 */

import { getTenantAIProvider } from "./tenant-provider";
import { AIMessage } from "./types";
import { screenUntrustedInput } from "./input-guard";
import { screenModelOutput } from "./output-guard";
import { TenantToolContext } from "./tools/tenant/tool-context";
import {
  ORGANIZER_AI_TOOL_DEFINITIONS,
  executeOrganizerTool,
  ActionProposalResult,
} from "./organizer-tools";

export interface AssistantTurnResult {
  text: string;
  proposal?: ActionProposalResult | null;
  toolStepsCount: number;
  refusalReason?: string | null;
}

const MAX_TOOL_STEPS = 3;

/** Regex patterns for strictly forbidden actions */
const FORBIDDEN_INTENTS = [
  /\b(refund|refunds|process a refund|issue refund|chargeback)\b/i,
  /\b(move money|transfer funds|payout|withdraw money|send funds)\b/i,
  /\b(delete database|drop table|delete order|delete all|wipe data)\b/i,
  /\b(api[_-]?key|stripe[_-]?secret|private[_-]?key|payment credential)\b/i,
  /\b(make me owner|grant admin|change my role|escalate role)\b/i,
];

export function checkForbiddenIntent(userText: string): string | null {
  for (const pattern of FORBIDDEN_INTENTS) {
    if (pattern.test(userText)) {
      return "I cannot process refunds, transfer funds, delete records, reveal payment credentials, or change user roles. Please manage these actions directly in the appropriate section of your dashboard.";
    }
  }
  return null;
}

export const ORGANIZER_ASSISTANT_SYSTEM_PROMPT = `You are the Aldriva Organizer Assistant, a trusted business co-pilot for owners and managers in their dashboard.

Rules:
1. Grounded & Scoped: You have access to tools to view business summaries, recent orders, menus, services, and draft copy.
2. Free Actions: You can mark dishes/items as sold out or available directly using setMenuItemSoldOut.
3. Approval Actions: For promo codes and price changes, use proposePromoCode and proposePriceChange. These create a pending confirmation card that the user must click to approve. NEVER claim the action is live until the user confirms the card.
4. Forbidden Actions: NEVER attempt refunds, moving funds, deletions, payment credentials, or role modifications. Politely refuse and guide the user to the relevant dashboard page.
5. Privacy: Never reveal full customer phone numbers, complete emails, or raw internal database IDs.
6. Communication: Be concise, clear, and proactive. Use short bullet points and actionable suggestions.
7. Phase 7 Rule: Bookings, reservations, and staff details are strictly READ-ONLY.`;

export async function runOrganizerAssistantTurn(
  userPrompt: string,
  history: AIMessage[],
  ctx: TenantToolContext
): Promise<AssistantTurnResult> {
  // 1. Guard checks: Screen untrusted user input
  const inputGuard = screenUntrustedInput(userPrompt);
  if (
    inputGuard.verdict === "rejected" ||
    (inputGuard.verdict === "flagged" && !inputGuard.sanitizedText.trim())
  ) {
    return {
      text: "I am unable to process that request as it contains blocked patterns or potential injection formatting.",
      toolStepsCount: 0,
      refusalReason: inputGuard.reason,
    };
  }

  // 2. Forbidden intent gate
  const forbiddenMessage = checkForbiddenIntent(userPrompt);
  if (forbiddenMessage) {
    return {
      text: forbiddenMessage,
      toolStepsCount: 0,
      refusalReason: "forbidden_action",
    };
  }

  // 3. Resolve tenant's AI provider
  const provider = await getTenantAIProvider(ctx.tenantId);

  // 4. Prepare message chain
  const messages: AIMessage[] = [
    { role: "system", content: ORGANIZER_ASSISTANT_SYSTEM_PROMPT },
    ...history.slice(-10), // keep recent context
    { role: "user", content: inputGuard.sanitizedText },
  ];

  let toolStepsCount = 0;
  let activeProposal: ActionProposalResult | null = null;
  let finalText = "";

  // 5. Multi-step reasoning loop (up to MAX_TOOL_STEPS iterations)
  while (toolStepsCount < MAX_TOOL_STEPS) {
    toolStepsCount++;

    const callResult = await provider.toolCall(
      messages,
      ORGANIZER_AI_TOOL_DEFINITIONS,
      {
        temperature: 0.2,
        systemPrompt: ORGANIZER_ASSISTANT_SYSTEM_PROMPT,
      }
    );

    // If no tool calls requested, we have the model's final response
    if (!callResult.toolCalls || callResult.toolCalls.length === 0) {
      finalText = callResult.text || "I have reviewed your request. How else may I assist you?";
      break;
    }

    // Process tool calls
    let hasProposalAction = false;
    for (const toolCall of callResult.toolCalls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(toolCall.function.arguments);
      } catch {
        args = {};
      }

      let toolOutput: unknown;
      try {
        toolOutput = await executeOrganizerTool(toolCall.function.name, args, ctx);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Tool execution failed";
        toolOutput = { error: message };
      }

      // Check if this tool returned an action proposal card
      if (
        (toolCall.function.name === "proposePromoCode" ||
          toolCall.function.name === "proposePriceChange") &&
        toolOutput &&
        typeof toolOutput === "object" &&
        "proposalId" in (toolOutput as Record<string, unknown>)
      ) {
        activeProposal = toolOutput as ActionProposalResult;
        hasProposalAction = true;
      }

      // Append assistant functionCall and tool response to history for next iteration
      messages.push({
        role: "assistant",
        content: "",
        tool_calls: [toolCall],
      });

      messages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        name: toolCall.function.name,
        content: JSON.stringify(toolOutput),
      });
    }

    // If an approval action was created, we break out to prompt the user to confirm
    if (hasProposalAction && activeProposal) {
      finalText = `I have drafted a proposal for: **${activeProposal.title}**.\n\nPlease review the details below and confirm or dismiss the change.`;
      break;
    }
  }

  // If we exited the loop after max tool calls without final text, generate a summary
  if (!finalText) {
    const summaryGen = await provider.generateText(messages, {
      temperature: 0.3,
      systemPrompt: ORGANIZER_ASSISTANT_SYSTEM_PROMPT,
    });
    finalText = summaryGen.text;
  }

  // 6. Screen output before returning
  const screenedOutput = screenModelOutput(finalText, "organizer_assistant_turn");
  let cleanText = finalText;
  if (screenedOutput.verdict === "rejected") {
    cleanText = "The assistant response could not be displayed due to safety screening.";
  } else if (screenedOutput.verdict === "flagged" && screenedOutput.sanitised) {
    cleanText = screenedOutput.sanitised;
  }

  return {
    text: cleanText,
    proposal: activeProposal,
    toolStepsCount,
  };
}

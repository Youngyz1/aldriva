"use client";

import { useState } from "react";
import {
  IconCheck,
  IconX,
  IconClock,
  IconTag,
  IconCurrencyDollar,
  IconAlertCircle,
  IconBook,
} from "@tabler/icons-react";
import { confirmActionProposalAction, rejectActionProposalAction } from "@/lib/actions/organizer-ai";

export interface ActionProposalData {
  proposalId: string;
  actionType: string;
  title: string;
  description: string;
  parameters: Record<string, unknown>;
  requiredRole: string;
  status: "pending" | "confirmed" | "rejected" | "expired";
  expiresAt: string;
}

interface ActionProposalCardProps {
  proposal: ActionProposalData;
  orgId: string;
  onResolved?: (status: "confirmed" | "rejected", message?: string) => void;
}

export default function ActionProposalCard({
  proposal,
  orgId,
  onResolved,
}: ActionProposalCardProps) {
  const [status, setStatus] = useState<"pending" | "confirmed" | "rejected" | "expired">(
    proposal.status
  );
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const isPending = status === "pending";

  const handleConfirm = async () => {
    if (!isPending || loading) return;
    setLoading(true);
    setFeedback(null);

    try {
      const res = await confirmActionProposalAction(orgId, proposal.proposalId);
      if (res.ok) {
        setStatus("confirmed");
        setFeedback(res.message || "Action applied successfully.");
        onResolved?.("confirmed", res.message);
      } else {
        setFeedback(res.error || "Failed to confirm action.");
      }
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : "Error executing action.");
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = async () => {
    if (!isPending || loading) return;
    setLoading(true);
    setFeedback(null);

    try {
      const res = await rejectActionProposalAction(orgId, proposal.proposalId);
      if (res.ok) {
        setStatus("rejected");
        setFeedback("Proposal dismissed.");
        onResolved?.("rejected");
      } else {
        setFeedback(res.error || "Failed to dismiss.");
      }
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : "Error dismissing proposal.");
    } finally {
      setLoading(false);
    }
  };

  const icon =
    proposal.actionType === "promo_code_create" ? (
      <IconTag className="h-5 w-5 text-orange-600" />
    ) : proposal.actionType === "save_knowledge_note" ? (
      <IconBook className="h-5 w-5 text-orange-600" />
    ) : proposal.actionType === "store_hours_update" ? (
      <IconClock className="h-5 w-5 text-orange-600" />
    ) : (
      <IconCurrencyDollar className="h-5 w-5 text-orange-600" />
    );

  return (
    <div className="my-3 rounded-xl border border-zinc-200 bg-white p-4 text-zinc-900 shadow-none">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-orange-50 p-2 text-orange-600">{icon}</div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-orange-700">
                Action Proposal
              </span>
              <span className="inline-flex items-center gap-1 rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600">
                <IconClock className="h-3 w-3" /> 15m expiry
              </span>
            </div>
            <h4 className="text-base font-medium text-zinc-900">{proposal.title}</h4>
          </div>
        </div>

        {status === "confirmed" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
            <IconCheck className="h-3.5 w-3.5" /> Confirmed
          </span>
        )}
        {status === "rejected" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600">
            <IconX className="h-3.5 w-3.5" /> Dismissed
          </span>
        )}
      </div>

      {/* For store_hours_update the before→after block below already shows the full change;
          showing the generic description too would print the same line twice. */}
      {proposal.actionType !== "store_hours_update" && (
        <p className="mt-2 text-sm text-zinc-600">{proposal.description}</p>
      )}

      {/* Parameter details preview */}
      {proposal.actionType === "store_hours_update" ? (
        <div className="mt-3 rounded-lg bg-zinc-50 p-2.5 text-xs text-zinc-700">
          <div className="font-medium text-zinc-900">Proposed change (before → after):</div>
          <div className="mt-1 space-y-0.5">
            {typeof proposal.parameters.summary === "string" ? (
              <p className="text-zinc-800">{proposal.parameters.summary}</p>
            ) : (
              <p className="text-zinc-500">{proposal.description}</p>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-lg bg-zinc-50 p-2.5 text-xs text-zinc-700">
          <div className="font-medium text-zinc-900">Stored Parameters:</div>
          <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {Object.entries(proposal.parameters).map(([key, val]) => (
              <div key={key}>
                <span className="text-zinc-500">{key}:</span>{" "}
                <span className="font-mono text-zinc-800">
                  {typeof val === "object" ? JSON.stringify(val) : String(val ?? "none")}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`mt-2 flex items-center gap-1.5 text-xs ${
            status === "confirmed" ? "text-emerald-600" : "text-amber-700"
          }`}
        >
          <IconAlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {isPending && (
        <div className="mt-3.5 flex items-center justify-end gap-2 border-t border-zinc-100 pt-3">
          <button
            type="button"
            onClick={handleDismiss}
            disabled={loading}
            className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-orange-700 disabled:opacity-50"
          >
            <IconCheck className="h-3.5 w-3.5" />
            {loading ? "Executing..." : "Confirm & Apply"}
          </button>
        </div>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { IconTrash as Trash2 } from "@tabler/icons-react";

export default function FundraiserDeleteCard({
  fundraiserId,
  title,
  hasDonations,
}: {
  fundraiserId: string;
  title: string;
  hasDonations: boolean;
}) {
  const router = useRouter();
  const [showConfirm, setShowConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function handleDelete() {
    setDeleting(true);
    setError("");
    try {
      const res = await fetch(`/api/dashboard/fundraisers/${fundraiserId}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Delete failed.");
        return;
      }
      router.push("/dashboard/fundraisers");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="rounded-[22px] border border-red-500/25 bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">Delete fundraiser</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {hasDonations
              ? "Campaigns with donations cannot be deleted to preserve payment history."
              : "Permanently remove this fundraiser. This cannot be undone."}
          </p>
        </div>
        <button
          type="button"
          disabled={hasDonations}
          onClick={() => setShowConfirm(true)}
          className={
            hasDonations
              ? "inline-flex cursor-not-allowed items-center gap-1.5 rounded-full border border-border bg-muted px-4 py-2 text-xs font-semibold text-muted-foreground opacity-60"
              : "inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-500/20 dark:text-red-400"
          }
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Delete fundraiser</span>
        </button>
      </div>
      {error && (
        <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-semibold text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-[22px] border border-border bg-card p-6 shadow-lg">
            <h3 className="text-base font-bold text-foreground">Delete Fundraiser</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Delete &quot;{title}&quot;? This cannot be undone. Fundraisers with donation payment records are blocked.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

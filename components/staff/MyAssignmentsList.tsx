"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import {
  listMyRentalAssignments,
  type MyRentalAssignment,
} from "@/lib/actions/my-rental-assignments";

function formatDateTime(iso: string, locale: string) {
  return new Date(iso).toLocaleString(locale === "fr" ? "fr-CA" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Read-only view of my open rental assignments. The server/RPC returns only the
// signed-in person's own rows; this component shows only the fields displayed.
export default function MyAssignmentsList({ businessId }: { businessId: string }) {
  const locale = useLocale();
  const fr = locale === "fr";
  const [rows, setRows] = useState<MyRentalAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await listMyRentalAssignments(businessId);
    if (res.success) setRows(res.data);
    else setError(res.error);
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <p className="text-sm text-zinc-500">{fr ? "Chargement..." : "Loading..."}</p>;

  return (
    <div className="space-y-4">
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">{fr ? "Vous n'avez aucune affectation ouverte." : "You have no open assignments."}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.assignment_id} className="space-y-2 border-b border-zinc-200 py-4 text-sm last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold text-zinc-900">{r.booking_number}</span>
                <span className="text-xs font-semibold text-zinc-500">{r.assignment_status}</span>
              </div>
              {r.role_name && <p className="text-xs text-zinc-500">{fr ? "Rôle" : "Role"}: {r.role_name}</p>}
              <p className="text-zinc-700">
                {formatDateTime(r.starts_at, locale)} {fr ? "à" : "to"} {formatDateTime(r.ends_at, locale)}
              </p>
              {(r.pickup_branch_label || r.return_branch_label) && (
                <p className="text-xs text-zinc-500">
                  {r.pickup_branch_label ? `${fr ? "Prise en charge" : "Pickup"}: ${r.pickup_branch_label}` : ""}
                  {r.pickup_branch_label && r.return_branch_label ? " - " : ""}
                  {r.return_branch_label ? `${fr ? "Retour" : "Return"}: ${r.return_branch_label}` : ""}
                </p>
              )}
              <p className="text-zinc-700">
                {r.customer_name}
                {r.customer_phone ? ` - ${r.customer_phone}` : ""}
              </p>
              {r.assignment_notes && <p className="text-xs text-zinc-500">{r.assignment_notes}</p>}
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-xs font-semibold text-red-600" role="alert">{error}</p>}
    </div>
  );
}
"use client";

import { useCallback, useEffect, useState } from "react";
import { IconRefresh } from "@tabler/icons-react";
import type { VisitorAssistantHealthPayload } from "@/app/api/admin/visitor-assistant/health/route";

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={
        ok
          ? "inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
          : "inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700"
      }
    >
      {label}: {ok ? "OK" : "Missing / Off"}
    </span>
  );
}

export function VisitorAssistantHealthPanel() {
  const [health, setHealth] = useState<VisitorAssistantHealthPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch("/api/admin/visitor-assistant/health", {
        method: "GET",
        cache: "no-store",
      });
      if (!res.ok) {
        setLoadError(true);
        return;
      }
      const data = (await res.json()) as VisitorAssistantHealthPayload;
      setHealth(data);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  return (
    <section className="space-y-3 border-b border-zinc-200 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950">
            Assistant Runtime Health
          </h2>
          <p className="text-xs text-zinc-600">
            Server-side readiness checks (booleans and counts only).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHealth()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
        >
          <IconRefresh className="h-3.5 w-3.5" aria-hidden="true" />
          {loading ? "Checking..." : "Refresh"}
        </button>
      </div>

      {loadError && (
        <p className="text-xs font-medium text-red-700">
          Unable to load assistant health status.
        </p>
      )}

      {health && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <StatusPill ok={health.killSwitchEnabled} label="Kill switch" />
            <StatusPill ok={health.providerConfigured} label="Gemini provider" />
            <StatusPill ok={health.sessionSecretValid} label="Session secret valid" />
            <StatusPill
              ok={health.rpcs.consumeVisitorSessionTurnCallable}
              label="RPC consume_visitor_session_turn"
            />
            <StatusPill
              ok={health.rpcs.reserveVisitorModelCallCallable}
              label="RPC reserve_visitor_model_call"
            />
            <span className="inline-flex items-center rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-xs font-medium text-zinc-800">
              Published guides: EN {health.publishedGuides.en} / FR{" "}
              {health.publishedGuides.fr}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-1">
            {Object.entries(health.env).map(([name, present]) => (
              <span
                key={name}
                className={
                  present
                    ? "rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[11px] text-zinc-700"
                    : "rounded-md border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] text-red-700"
                }
              >
                {name}: {present ? "set" : "missing"}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

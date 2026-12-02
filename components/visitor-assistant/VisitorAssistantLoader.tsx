"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { isVisitorAssistantEligiblePath } from "@/lib/visitor-assistant/ui-helpers";
import { VisitorAssistantWidget } from "./VisitorAssistantWidget";

export function VisitorAssistantLoader() {
  const pathname = usePathname();
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
  const eligible = isVisitorAssistantEligiblePath(pathname) && siteKey.length > 0;
  const [enabled, setEnabled] = useState(false);
  const [draftHandoffEnabled, setDraftHandoffEnabled] = useState(false);

  useEffect(() => {
    if (!eligible) {
      setEnabled(false);
      setDraftHandoffEnabled(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    fetch("/api/visitor-assistant/status", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return { enabled: false, draftHandoffEnabled: false };
        return (await res.json()) as {
          enabled?: boolean;
          draftHandoffEnabled?: boolean;
        };
      })
      .then((data) => {
        if (!cancelled) {
          const nextEnabled = data?.enabled === true;
          setEnabled(nextEnabled);
          setDraftHandoffEnabled(nextEnabled && data?.draftHandoffEnabled === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEnabled(false);
          setDraftHandoffEnabled(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [eligible]);

  if (!eligible || !enabled) {
    return null;
  }

  return (
    <VisitorAssistantWidget
      siteKey={siteKey}
      draftHandoffEnabled={draftHandoffEnabled}
    />
  );
}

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

  useEffect(() => {
    if (!eligible) {
      setEnabled(false);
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
        if (!res.ok) return { enabled: false };
        return (await res.json()) as { enabled?: boolean };
      })
      .then((data) => {
        if (!cancelled) {
          setEnabled(data?.enabled === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEnabled(false);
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

  return <VisitorAssistantWidget siteKey={siteKey} />;
}

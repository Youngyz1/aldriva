"use client";

import { useEffect } from "react";
import { DEVICE_TIMEZONE_COOKIE } from "@/lib/date-timezone";

export function TimezoneSync() {
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!tz || typeof tz !== "string") return;
      const encoded = encodeURIComponent(tz);
      const current = document.cookie
        .split("; ")
        .find((c) => c.startsWith(`${DEVICE_TIMEZONE_COOKIE}=`))
        ?.split("=")[1];
      if (current !== encoded) {
        document.cookie = `${DEVICE_TIMEZONE_COOKIE}=${encoded}; path=/; max-age=31536000; samesite=lax`;
      }
    } catch {
      // Ignore environments without Intl timezone support
    }
  }, []);

  return null;
}

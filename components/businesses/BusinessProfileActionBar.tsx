"use client";

import { useEffect, useState } from "react";
import {
  IconBrandWhatsapp,
  IconMail,
  IconMapPin,
  IconPhone,
  IconShare2,
  IconWorld,
} from "@tabler/icons-react";
import type { BusinessProfileAction } from "@/lib/business-profile-rules.mjs";

type Labels = {
  actionBar: string;
  call: string;
  whatsapp: string;
  email: string;
  website: string;
  directions: string;
  share: string;
  shareComplete: string;
  copied: string;
  copyFailed: string;
};

const icons = {
  call: IconPhone,
  whatsapp: IconBrandWhatsapp,
  email: IconMail,
  website: IconWorld,
  directions: IconMapPin,
  share: IconShare2,
};

export function BusinessProfileActionBar({
  actions,
  labels,
  shareTitle,
}: {
  actions: BusinessProfileAction[];
  labels: Labels;
  shareTitle: string;
}) {
  const [shareStatus, setShareStatus] = useState("");
  const [footerVisible, setFooterVisible] = useState(false);

  useEffect(() => {
    const footer = document.querySelector("footer");
    if (!footer || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(([entry]) => {
      setFooterVisible(entry.isIntersecting);
    });
    observer.observe(footer);
    return () => observer.disconnect();
  }, []);

  async function sharePage() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: shareTitle, url });
        setShareStatus(labels.shareComplete);
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareStatus(labels.copied);
    } catch {
      setShareStatus(labels.copyFailed);
    }
  }

  return (
    <nav
      aria-label={labels.actionBar}
      className={`fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] md:static md:mx-auto md:max-w-[1080px] md:border-0 md:pb-0 md:px-0 ${footerVisible ? "hidden md:block" : ""}`}
    >
      <div className="mx-0 flex w-[calc(100%-7rem)] max-w-[1080px] flex-wrap items-stretch justify-center gap-1 px-2 py-1.5 md:mx-auto md:w-full md:justify-start md:px-0 md:py-0">
        {actions.map((action) => {
          const Icon = icons[action.kind];
          const label = labels[action.kind];
          const className =
            "flex min-h-14 min-w-12 max-w-24 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-xs font-semibold leading-tight transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 focus-visible:ring-offset-2 md:min-w-24 md:max-w-none md:flex-none md:flex-row md:gap-2 md:px-3 " +
            (action.kind === "call"
              ? "bg-orange-700 text-white hover:bg-orange-800"
              : "text-zinc-700 hover:bg-zinc-100");

          if (action.kind === "share") {
            return (
              <button key={action.kind} type="button" onClick={sharePage} className={className}>
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0" stroke={1.8} />
                <span>{label}</span>
              </button>
            );
          }

          if (!action.href) return null;
          const opensNewTab = action.kind === "website" || action.kind === "directions" || action.kind === "whatsapp";
          return (
            <a
              key={action.kind}
              href={action.href}
              target={opensNewTab ? "_blank" : undefined}
              rel={opensNewTab ? "noopener noreferrer" : undefined}
              className={className}
            >
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" stroke={1.8} />
              <span>{label}</span>
            </a>
          );
        })}
      </div>
      <p role="status" aria-live="polite" className="sr-only">{shareStatus}</p>
    </nav>
  );
}

"use client";

/**
 * Slim rotating notification bar that replaces the Needs attention card.
 * Shows one real attention item at a time (auto-advancing every 5s unless
 * paused on hover/touch/focus, or reduced motion is preferred), with
 * stacked-card edges behind it, a "1 of 9" count, a "See all" list, and a
 * close button that hides the bar until a new item arrives. Closing never
 * marks anything as done.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  IconAlertCircle as AlertCircle,
  IconChevronRight as ChevronRight,
  IconClock as Clock,
  IconFilePencil as FileEdit,
  IconShieldExclamation as ShieldAlert,
  IconX as X,
} from "@tabler/icons-react";

export interface NotificationBarItem {
  id: string;
  title: string;
  description?: string;
  href?: string;
  /** Ops kind (overview-types) or account category; only picks the icon. */
  iconKind?: string;
}

export interface NotificationBarProps {
  items: NotificationBarItem[];
  storageKey: string;
  organizerId?: string;
}

function ItemIcon({ iconKind }: { iconKind?: string }) {
  switch (iconKind) {
    case "pending_orders":
    case "overdue_orders":
    case "pending_reservations":
    case "upcoming_event":
      return <Clock className="h-4 w-4" aria-hidden="true" />;
    case "approval_pending":
    case "approval_rejected":
    case "approval_archived":
      return <ShieldAlert className="h-4 w-4" aria-hidden="true" />;
    case "unpublished_changes":
    case "draft":
      return <FileEdit className="h-4 w-4" aria-hidden="true" />;
    default:
      return <AlertCircle className="h-4 w-4" aria-hidden="true" />;
  }
}

function resolveItemHref(href: string | undefined, organizerId: string | undefined): string {
  if (!href) return organizerId ? `/dashboard/org/${organizerId}/overview` : "/dashboard";
  if (!organizerId) return href;
  return href
    .replace("ORDERS_PATH", `${organizerId}/orders`)
    .replace("RESERVATIONS_PATH", `${organizerId}/reservations`)
    .replace("BUILDER_PATH", `${organizerId}/website/builder`)
    .replace("SETTINGS_PATH", `${organizerId}/settings`);
}

function itemSignature(item: NotificationBarItem): string {
  return `${item.id}:${item.title}`;
}

const ROTATE_MS = 5000;
const STORAGE_PREFIX = "aldriva-notif-bar:";

export function NotificationBar({ items, storageKey, organizerId }: NotificationBarProps) {
  const t = useTranslations("Overview.attentionCard");
  const reduceMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [dismissed, setDismissed] = useState<string[] | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_PREFIX + storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      setDismissed(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
    } catch {
      setDismissed([]);
    }
  }, [storageKey]);

  const visible = useMemo(() => {
    if (dismissed === null) return [];
    const dismissedSet = new Set(dismissed);
    return items.filter((item) => !dismissedSet.has(itemSignature(item)));
  }, [dismissed, items]);

  const visibleKey = visible.map(itemSignature).join("|");

  useEffect(() => {
    setIndex(0);
    setShowAll(false);
  }, [visibleKey]);

  useEffect(() => {
    if (paused || reduceMotion || showAll || visible.length < 2) return;
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % visible.length);
    }, ROTATE_MS);
    return () => window.clearInterval(id);
  }, [paused, reduceMotion, showAll, visible.length]);

  useEffect(() => {
    if (!showAll) return;
    function onDocClick(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setShowAll(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [showAll]);

  if (dismissed === null || visible.length === 0) return null;

  const safeIndex = Math.min(index, visible.length - 1);
  const current = visible[safeIndex];
  const currentHref = resolveItemHref(current?.href, organizerId);

  function handleClose() {
    const next = Array.from(new Set([...dismissed!, ...visible.map(itemSignature)]));
    setDismissed(next);
    setShowAll(false);
    try {
      window.localStorage.setItem(STORAGE_PREFIX + storageKey, JSON.stringify(next));
    } catch {
      // Storage unavailable (private mode); bar stays hidden for this session.
    }
  }

  return (
    <div
      ref={rootRef}
      className="relative mx-auto w-full max-w-xl pb-3"
      role="status"
      aria-label={t("ariaLabel")}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
      onTouchCancel={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") setShowAll(false);
      }}
    >
      {/* Stacked-card edges behind the front card */}
      {visible.length > 1 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-5 bottom-0 top-3 rounded-full border border-border bg-muted/70"
        />
      )}
      {visible.length > 2 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 bottom-0 top-5 rounded-full border border-border bg-muted/40"
        />
      )}

      <div className="relative z-10 flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card py-1.5 pl-2 pr-1.5 text-card-foreground sm:gap-2">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
        >
          <ItemIcon iconKind={current?.iconKind} />
        </span>

        <Link
          href={currentHref}
          className="min-w-0 flex-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={current?.title}
        >
          <span className="block h-5 overflow-hidden">
            {reduceMotion ? (
              <span className="block truncate text-sm font-medium leading-5">{current?.title}</span>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={current?.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.25 }}
                  className="block truncate text-sm font-medium leading-5"
                >
                  {current?.title}
                </motion.span>
              </AnimatePresence>
            )}
          </span>
        </Link>

        <span aria-hidden="true" className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {t("ofCount", { current: safeIndex + 1, total: visible.length })}
        </span>

        {visible.length > 1 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="shrink-0 rounded-full px-2 py-1 text-xs font-semibold text-primary transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("seeAllBar")}
          </button>
        )}

        <button
          type="button"
          onClick={handleClose}
          aria-label={t("close")}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {showAll && (
        <div
          role="dialog"
          aria-label={t("title")}
          className="absolute inset-x-0 top-full z-40 -mt-1 max-h-80 overflow-y-auto rounded-3xl border border-border bg-card py-1.5 shadow-lg"
        >
          <ul className="divide-y divide-border">
            {visible.map((item) => {
              return (
                <li key={item.id}>
                  <Link
                    href={resolveItemHref(item.href, organizerId)}
                    onClick={() => setShowAll(false)}
                    className="group flex items-center gap-3 px-4 py-2.5 transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
                    >
                      <ItemIcon iconKind={item.iconKind} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {item.title}
                      </span>
                      {item.description && (
                        <span className="block truncate text-xs text-muted-foreground sm:text-[13px]">
                          {item.description}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

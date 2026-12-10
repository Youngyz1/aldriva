"use client";

/**
 * components/dashboard/overview/PeriodSelector.tsx
 *
 * Period selector matching docs/design/dashboard-overview/04-components.md §9.
 * Writes ?period= and optional ?from=&to= to URL params.
 *
 * Rendered through a portal straight into <body> with z-[60] — above the
 * global header (components/Navbar.tsx:109, `sticky top-0 z-50`), which
 * sits above every design-system sheet token (app/globals.css:128-132 top
 * out at --z-sheet: 40). The old inline, un-capped, bottom-anchored sheet
 * grew taller than the viewport and its top half rendered underneath that
 * header. On lg+ this renders as a popover anchored under the trigger
 * button instead of a bottom sheet, with its own max-height/scroll so it
 * is always fully visible without ever reaching under the header.
 */

import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import {
  IconCalendar as Calendar,
  IconChevronDown as ChevronDown,
  IconCheck as Check,
  IconX as X,
} from "@tabler/icons-react";
import {
  PERIOD_OPTIONS,
  resolvePeriodRange,
  validateCustomRange,
  formatPeriodRangeLabel,
  type PeriodKind,
} from "@/lib/dashboard/date-range";

export interface PeriodSelectorProps {
  currentPeriod: PeriodKind;
  timezone: string;
  from?: string;
  to?: string;
  className?: string;
}

const DESKTOP_BREAKPOINT_QUERY = "(min-width: 1024px)";
const POPOVER_WIDTH = 320;
const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 8;

interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function PeriodSelector({
  currentPeriod,
  timezone,
  from: initialFrom,
  to: initialTo,
  className = "",
}: PeriodSelectorProps) {
  const router = useRouter();
  const t = useTranslations("Overview.period");
  const locale = useLocale();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [anchorRect, setAnchorRect] = useState<AnchorRect | null>(null);
  const [selectedKind, setSelectedKind] = useState<PeriodKind>(currentPeriod);
  const [customFrom, setCustomFrom] = useState(initialFrom || "");
  const [customTo, setCustomTo] = useState(initialTo || "");
  const [customError, setCustomError] = useState<string | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const mql = window.matchMedia(DESKTOP_BREAKPOINT_QUERY);
    setIsDesktop(mql.matches);
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    const periodFromParams = searchParams.get("period") as PeriodKind | null;
    if (periodFromParams && periodFromParams !== selectedKind) {
      setSelectedKind(periodFromParams);
    }
  }, [selectedKind, searchParams]);

  // Recomputed client-side with the same pure resolver the server uses, so
  // the trigger button always shows the real applied range — never just
  // the kind name — and never silently disagrees with what the page
  // actually rendered for.
  const activeRange = resolvePeriodRange(currentPeriod, timezone, initialFrom, initialTo);
  const activeRangeLabel = formatPeriodRangeLabel(activeRange.from, activeRange.to, timezone, locale);

  // Anchor the desktop popover under the trigger; recomputed on open and
  // kept in sync while open since the header above it is sticky.
  useLayoutEffect(() => {
    if (!open) return;
    function measure() {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setAnchorRect({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
    }
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open]);

  // Escape and outside-click close the panel, on both the desktop popover
  // and the mobile sheet.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function handlePointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  function applyPeriod(kind: PeriodKind, fromDate?: string, toDate?: string) {
    const params = new URLSearchParams(searchParams?.toString() || "");
    if (kind === "today") {
      params.delete("period");
      params.delete("from");
      params.delete("to");
    } else {
      params.set("period", kind);
      if (kind === "custom" && fromDate && toDate) {
        params.set("from", fromDate);
        params.set("to", toDate);
      } else {
        params.delete("from");
        params.delete("to");
      }
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    setOpen(false);
  }

  function handleSelect(kind: PeriodKind) {
    setSelectedKind(kind);
    setCustomError(null);
    if (kind !== "custom") {
      applyPeriod(kind);
    }
  }

  function handleApplyCustom() {
    const result = validateCustomRange(customFrom, customTo);
    if (!result.valid) {
      const errorText = result.error === "Choose both a start and an end date."
        ? t("chooseBothDates")
        : result.error === "Enter valid dates."
        ? t("validDates")
        : t("dateOrder");
      setCustomError(errorText);
      return;
    }
    setCustomError(null);
    applyPeriod("custom", customFrom, customTo);
  }

  const panelInner = (
    <>
      <div className="flex items-center justify-between border-b border-border pb-3">
        <div>
          <h3 className="text-base font-bold text-foreground">{t("selectPeriod")}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("timezone", { timezone })}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={t("close")}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 divide-y divide-border">
        {PERIOD_OPTIONS.map((opt) => {
          const isSelected = selectedKind === opt.kind;
          return (
            <button
              key={opt.kind}
              type="button"
              onClick={() => handleSelect(opt.kind)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-lg px-2 py-3 text-left text-foreground transition hover:bg-muted"
            >
              <span
                className={`text-sm ${
                  isSelected ? "font-bold text-primary" : "font-medium text-foreground"
                }`}
              >
                {t(opt.kind)}
              </span>
              {isSelected && <Check className="h-4 w-4 shrink-0 text-primary" />}
            </button>
          );
        })}
      </div>

      {selectedKind === "custom" && (
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {t("from")}
              </label>
              <input
                type="date"
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value);
                  setCustomError(null);
                }}
                aria-invalid={customError ? "true" : undefined}
                className={`min-h-[44px] w-full rounded-lg border bg-background px-3 py-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring ${customError ? "border-destructive" : "border-border"}`}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {t("to")}
              </label>
              <input
                type="date"
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value);
                  setCustomError(null);
                }}
                aria-invalid={customError ? "true" : undefined}
                className={`min-h-[44px] w-full rounded-lg border bg-background px-3 py-2 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring ${customError ? "border-destructive" : "border-border"}`}
              />
            </div>
          </div>
          {customError && (
            <p role="alert" className="text-xs font-semibold text-destructive">
              {customError}
            </p>
          )}
          <button
            type="button"
            onClick={handleApplyCustom}
            className="min-h-[44px] w-full rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
          >
            {t("applyCustomRange")}
          </button>
        </div>
      )}
    </>
  );

  // Desktop: dropdown popover anchored under the trigger, capped to fit
  // under the viewport bottom with its own scroll if content overflows.
  const desktopPopover = anchorRect ? (
    <div
      ref={panelRef}
      className="fixed z-[60] w-[320px] overflow-y-auto rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-xl"
      style={{
        top: anchorRect.bottom + POPOVER_GAP,
        left: Math.min(
          Math.max(VIEWPORT_MARGIN, anchorRect.left),
          window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN
        ),
        maxHeight: Math.max(240, window.innerHeight - anchorRect.bottom - POPOVER_GAP - VIEWPORT_MARGIN),
      }}
      role="dialog"
      aria-label={t("selectPeriod")}
    >
      {panelInner}
    </div>
  ) : null;

  // Mobile: bottom sheet, height-capped so it can never reach under the
  // sticky header regardless of content length.
  const mobileSheet = (
    <div className="fixed inset-0 z-[60] flex items-end justify-center">
      <div
        className="fixed inset-0 bg-black/40 transition-opacity"
        onClick={() => setOpen(false)}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className="relative max-h-[calc(100vh-5rem)] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-popover p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-popover-foreground shadow-xl animate-in slide-in-from-bottom duration-200"
        role="dialog"
        aria-label={t("selectPeriod")}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-muted" />
        {panelInner}
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold text-foreground transition hover:bg-muted active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${className}`}
      >
        <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="flex flex-col items-start leading-tight">
          <span>{t(currentPeriod)}</span>
          {currentPeriod !== "today" && (
            <span className="text-[10px] font-medium text-muted-foreground">{activeRangeLabel}</span>
          )}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
      </button>

      {mounted && open
        ? createPortal(isDesktop ? desktopPopover : mobileSheet, document.body)
        : null}
    </>
  );
}

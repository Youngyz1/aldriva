"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { motion } from "motion/react";
import { AnimatedAldrivaWordmark } from "@/components/homepage/AnimatedAldrivaWordmark";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";

type HeroContextValue = {
  expanded: boolean;
  focusedId: string | null;
  hasCards: boolean;
  preview: boolean;
  setExpanded: (value: boolean) => void;
  setFocusedId: (value: string | null) => void;
  setHasCards: (value: boolean) => void;
  reset: () => void;
};

const HeroContext = createContext<HeroContextValue | null>(null);

function usePrefersReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reducedMotion;
}

function useHeroViewport() {
  const [viewport, setViewport] = useState({ mobile: false, compact: false });
  useEffect(() => {
    const mobileQuery = window.matchMedia("(max-width: 650px)");
    const compactQuery = window.matchMedia("(min-width: 651px) and (max-height: 650px)");
    const update = () => setViewport({ mobile: mobileQuery.matches, compact: compactQuery.matches });
    update();
    mobileQuery.addEventListener("change", update);
    compactQuery.addEventListener("change", update);
    return () => {
      mobileQuery.removeEventListener("change", update);
      compactQuery.removeEventListener("change", update);
    };
  }, []);
  return viewport;
}

const GATHERED_POSITIONS = [
  { left: 36, top: 16, rotate: -2 }, { left: 50, top: 14, rotate: 1 }, { left: 64, top: 15, rotate: -1 },
  { left: 28, top: 37, rotate: 2 }, { left: 72, top: 37, rotate: -2 },
  { left: 28, top: 55, rotate: -1 }, { left: 72, top: 55, rotate: 1 },
  { left: 36, top: 67, rotate: -2 }, { left: 50, top: 69, rotate: 1 }, { left: 64, top: 66, rotate: -1 },
] as const;

const SPREAD_POSITIONS = [
  { left: 35, top: 17, rotate: -2 }, { left: 50, top: 15, rotate: 1 }, { left: 65, top: 16, rotate: -1 },
  { left: 27, top: 36, rotate: 2 }, { left: 73, top: 36, rotate: -2 },
  { left: 27, top: 56, rotate: -1 }, { left: 73, top: 56, rotate: 1 },
  { left: 35, top: 67, rotate: -2 }, { left: 50, top: 69, rotate: 1 }, { left: 65, top: 66, rotate: -1 },
] as const;

const MOBILE_GATHERED_POSITIONS = [
  { left: 34, top: 14, rotate: 0 }, { left: 66, top: 14, rotate: 0 },
  { left: 27, top: 31, rotate: 0 }, { left: 50, top: 31, rotate: 0 }, { left: 73, top: 31, rotate: 0 },
  { left: 27, top: 49, rotate: 0 }, { left: 50, top: 49, rotate: 0 }, { left: 73, top: 49, rotate: 0 },
  { left: 34, top: 59, rotate: 0 }, { left: 66, top: 59, rotate: 0 },
] as const;

const MOBILE_SPREAD_POSITIONS = [
  { left: 33, top: 15, rotate: 0 }, { left: 67, top: 15, rotate: 0 },
  { left: 26, top: 32, rotate: 0 }, { left: 50, top: 32, rotate: 0 }, { left: 74, top: 32, rotate: 0 },
  { left: 26, top: 50, rotate: 0 }, { left: 50, top: 50, rotate: 0 }, { left: 74, top: 50, rotate: 0 },
  { left: 33, top: 59, rotate: 0 }, { left: 67, top: 59, rotate: 0 },
] as const;

const MOBILE_COOKIE_GATHERED_TOPS = [13, 13, 27, 27, 27, 39, 39, 39, 48, 48] as const;
const MOBILE_COOKIE_SPREAD_TOPS = [14, 14, 28, 28, 28, 40, 40, 40, 48, 48] as const;

const REDUCED_DESKTOP_POSITIONS = GATHERED_POSITIONS.map((point) => ({ ...point, rotate: 0 }));
const REDUCED_MOBILE_POSITIONS = MOBILE_GATHERED_POSITIONS.map((point) => ({ ...point, rotate: 0 }));
const COMPACT_GATHERED_POSITIONS = [
  { left: 36, top: 24, rotate: -1 }, { left: 50, top: 23, rotate: 1 }, { left: 64, top: 23, rotate: -1 },
  { left: 29, top: 38, rotate: 1 }, { left: 71, top: 38, rotate: -1 },
  { left: 29, top: 48, rotate: -1 }, { left: 71, top: 48, rotate: 1 },
  { left: 36, top: 54, rotate: -1 }, { left: 50, top: 56, rotate: 1 }, { left: 64, top: 54, rotate: -1 },
] as const;
const COMPACT_SPREAD_POSITIONS = [
  { left: 35, top: 24, rotate: -1 }, { left: 50, top: 23, rotate: 1 }, { left: 65, top: 23, rotate: -1 },
  { left: 28, top: 38, rotate: 1 }, { left: 72, top: 38, rotate: -1 },
  { left: 28, top: 49, rotate: -1 }, { left: 72, top: 49, rotate: 1 },
  { left: 35, top: 54, rotate: -1 }, { left: 50, top: 56, rotate: 1 }, { left: 65, top: 54, rotate: -1 },
] as const;
const REDUCED_COMPACT_POSITIONS = COMPACT_GATHERED_POSITIONS.map((point) => ({ ...point, rotate: 0 }));

const CARD_SHAPES = ["aspect-[4/3]", "aspect-[3/4]", "aspect-square", "aspect-[3/4]", "aspect-[4/3]", "aspect-square", "aspect-[4/3]", "aspect-square", "aspect-[3/4]", "aspect-[4/3]"] as const;
const CARD_SCALES = [1, 1.02, 1.04, 1, 1.02, 1, 1, 1, 1, 1] as const;
const CARD_SIZE_FACTORS = [1, 0.82, 0.94, 0.78, 0.86, 0.9, 0.8, 0.96, 0.82, 0.9] as const;

function positionsForCount(count: number, expanded: boolean, mobile: boolean, compact: boolean, reducedMotion = false) {
  if (count === 1) return [{ left: 50, top: 50, rotate: 0 }];
  const layout = mobile
    ? reducedMotion ? REDUCED_MOBILE_POSITIONS : expanded ? MOBILE_SPREAD_POSITIONS : MOBILE_GATHERED_POSITIONS
    : compact
      ? reducedMotion ? REDUCED_COMPACT_POSITIONS : expanded ? COMPACT_SPREAD_POSITIONS : COMPACT_GATHERED_POSITIONS
      : reducedMotion ? REDUCED_DESKTOP_POSITIONS : expanded ? SPREAD_POSITIONS : GATHERED_POSITIONS;
  return Array.from({ length: count }, (_, index) => {
    const layoutIndex = count === 10 ? index : Math.round(index * (layout.length - 1) / (count - 1));
    return layout[layoutIndex];
  });
}

export function HomepageHeroRingSkeleton() {
  return (
    <div aria-hidden="true" className="absolute inset-0">
      {Array.from({ length: 10 }, (_, index) => {
        const point = positionsForCount(10, false, false, false)[index];
        const mobilePoint = positionsForCount(10, false, true, false)[index];
        const compactPoint = positionsForCount(10, false, false, true)[index];
        return (
          <div
            key={index}
            data-hero-skeleton-card
            className={`absolute ${CARD_SHAPES[index]} min-h-24 w-[min(18cqw,19cqh)] animate-pulse rounded-xl border border-zinc-200 bg-zinc-100`}
            style={{
              left: `${point.left}%`, top: `${point.top}%`,
              "--hero-skeleton-mobile-left": `${mobilePoint.left}%`,
              "--hero-skeleton-mobile-top": `${mobilePoint.top}%`,
              "--hero-skeleton-compact-left": `${compactPoint.left}%`,
              "--hero-skeleton-compact-top": `${compactPoint.top}%`,
              transform: `translate(-50%, -50%) rotate(${point.rotate}deg) scale(${CARD_SIZE_FACTORS[index]})`,
            } as React.CSSProperties}
          />
        );
      })}
    </div>
  );
}

/** Shared public hero shell; cards are a client slot so server fetch can suspend independently. */
export function HomepageHeroShell({ children, preview = false, wordmark }: { children: React.ReactNode; preview?: boolean; wordmark?: React.ReactNode }) {
  const t = useTranslations("Homepage");
  const reducedMotion = usePrefersReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [hasCards, setHasCards] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const touchRevealedRef = useRef(false);
  const pendingPointer = useRef<{ x: number; y: number } | null>(null);
  const pointerFrame = useRef<number | null>(null);
  const reset = useCallback(() => {
    setExpanded(false);
    setFocusedId(null);
    touchRevealedRef.current = false;
  }, []);
  const context = useMemo(() => ({ expanded, focusedId, hasCards, preview, setExpanded, setFocusedId, setHasCards, reset }), [expanded, focusedId, hasCards, preview, reset]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") reset();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reset]);

  useEffect(() => {
    if (hasCards && !reducedMotion && stageRef.current?.matches(":hover")) setExpanded(true);
  }, [hasCards, reducedMotion]);

  useEffect(() => {
    const onDocumentPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !touchRevealedRef.current) return;
      const target = event.target;
      if (target instanceof Node && stageRef.current?.contains(target)) return;
      reset();
    };
    document.addEventListener("pointerdown", onDocumentPointerDown);
    return () => document.removeEventListener("pointerdown", onDocumentPointerDown);
  }, [reset]);

  useEffect(() => () => {
    if (pointerFrame.current !== null) cancelAnimationFrame(pointerFrame.current);
  }, []);

  const schedulePointerFocus = (x: number, y: number) => {
    pendingPointer.current = { x, y };
    if (pointerFrame.current !== null) return;
    pointerFrame.current = requestAnimationFrame(() => {
      pointerFrame.current = null;
      const point = pendingPointer.current;
      const stage = stageRef.current;
      if (!point || !stage) return;
      const rect = stage.getBoundingClientRect();
      const cards = Array.from(stage.querySelectorAll<HTMLElement>("[data-hero-card]"));
      let closest: HTMLElement | null = null;
      let closestDistance = Number.POSITIVE_INFINITY;
      for (const card of cards) {
        const cardRect = card.getBoundingClientRect();
        const distance = Math.hypot(point.x - (cardRect.left + cardRect.width / 2), point.y - (cardRect.top + cardRect.height / 2));
        if (distance < closestDistance) { closest = card; closestDistance = distance; }
      }
      const radius = Math.min(rect.width, rect.height) * 0.3;
      setFocusedId(closest && closestDistance <= radius ? closest.dataset.heroCard ?? null : null);
    });
  };

  return (
    <HeroContext.Provider value={context}>
      <section className="bg-white" aria-labelledby="homepage-hero-title">
        <div
          ref={stageRef}
          data-hero-stage
          className="relative isolate w-full [container-type:size]"
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse" && hasCards && !reducedMotion && !(event.target as HTMLElement).closest("[data-hero-bar]")) setExpanded(true);
          }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse" && !reducedMotion) reset(); }}
          onPointerOver={(event) => {
            if (event.pointerType !== "mouse" || reducedMotion) return;
            if ((event.target as HTMLElement).closest("[data-hero-bar]")) reset();
            else if (hasCards) setExpanded(true);
          }}
          onPointerDown={(event) => {
            if (event.pointerType !== "touch" || touchRevealedRef.current) return;
            touchRevealedRef.current = true;
            setExpanded(true);
            setFocusedId(null);
            if ((event.target as HTMLElement).closest("[data-hero-card]")) event.preventDefault();
          }}
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse") return;
            schedulePointerFocus(event.clientX, event.clientY);
          }}
        >
          <AnimatedAldrivaWordmark
            active={expanded && hasCards && !reducedMotion}
            reducedMotion={reducedMotion}
            className={`pointer-events-none absolute inset-x-0 z-50 flex w-full justify-center ${reducedMotion ? "top-4" : "top-1/2 -translate-y-1/2"}`}
          >
            {wordmark ?? <span data-aldriva-wordmark className="inline-flex whitespace-nowrap text-[clamp(4rem,12.25vw,15rem)] font-semibold leading-none tracking-[0.15em] text-zinc-950 max-[650px]:text-[clamp(3rem,16.5vw,4.5rem)] max-[650px]:tracking-[0.18em]">ALDRIVA</span>}
          </AnimatedAldrivaWordmark>
          {children}
          <div data-hero-bar className="pointer-events-none absolute inset-x-0 z-40 flex justify-center px-3">
            <div className="pointer-events-auto flex max-w-[min(100%,56rem)] items-center justify-center gap-3 rounded-full bg-zinc-950 px-4 py-3 text-white sm:gap-4 sm:px-6">
              <p className="max-w-[34rem] text-center text-xs font-medium leading-tight sm:text-sm">{t("platformHeroBarLine")}</p>
              <div className="flex shrink-0 items-center gap-2">
                <Link href="/signup" className="inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--primary)] px-4 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 sm:px-5">
                  {t("platformHeroGetStarted")}
                </Link>
                <Link href="/events" className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-4 text-sm font-semibold text-[var(--primary)] transition hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950 sm:px-5">
                  {t("platformHeroExplore")}
                </Link>
              </div>
            </div>
          </div>
        </div>

        <div data-hero-copy className="mx-auto max-w-4xl px-4 pb-8 pt-12 text-center sm:px-6 sm:pb-12 sm:pt-16">
          <h1 id="homepage-hero-title" className="text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-zinc-950 sm:text-5xl lg:text-5xl max-[650px]:text-[2rem]">
            {t("platformHeroLead")} <span className="text-[var(--primary)]">{t("platformHeroAccent")}</span>
          </h1>
          <p className="mx-auto mt-2 max-w-2xl text-pretty text-sm leading-6 text-zinc-600 sm:mt-3 sm:text-base sm:leading-7 max-[650px]:mt-1 max-[650px]:text-[0.875rem] max-[650px]:leading-5">
            {t("platformHeroDescription")}
          </p>
        </div>
      </section>

      <nav aria-label={t("audienceLabel")} className="mx-auto grid max-w-6xl gap-3 px-3 pb-6 sm:grid-cols-2 sm:px-6 lg:px-8">
        <Link href="/signup" className="flex min-h-14 items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-sm font-semibold text-zinc-800 transition hover:border-[var(--primary)] hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
          <span>{t("audienceBusiness")}</span><span aria-hidden="true" className="text-lg text-[var(--primary)]">→</span>
        </Link>
        <Link href="/events" className="flex min-h-14 items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-sm font-semibold text-zinc-800 transition hover:border-[var(--primary)] hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
          <span>{t("audienceDiscover")}</span><span aria-hidden="true" className="text-lg text-[var(--primary)]">→</span>
        </Link>
      </nav>
      {preview && <p className="mx-auto max-w-6xl px-3 pb-3 text-xs text-zinc-500">Admin preview · card links are not followed</p>}
    </HeroContext.Provider>
  );
}

export function HeroCardRing({ cards }: { cards: HomepageHeroCard[] }) {
  const locale = useLocale();
  const reduceMotion = usePrefersReducedMotion();
  // Keep responsive state local to this Suspense child. Updating it in the
  // parent can change the server-rendered card markup before this child
  // hydrates, producing a client/server mismatch.
  const viewport = useHeroViewport();
  const interaction = useContext(HeroContext);
  const fallbackContext = useMemo<HeroContextValue>(() => ({ expanded: false, focusedId: null, hasCards: false, preview: false, setExpanded: () => {}, setFocusedId: () => {}, setHasCards: () => {}, reset: () => {} }), []);
  const { expanded, focusedId, preview, setExpanded, setFocusedId, setHasCards } = interaction ?? fallbackContext;
  const { mobile, compact } = viewport;
  const touchFocusedRef = useRef<string | null>(null);
  const lastPointerType = useRef<string>("");
  const videoRefs = useRef(new Map<string, HTMLVideoElement>());
  const [videoReadyId, setVideoReadyId] = useState<string | null>(null);
  const shownCards = cards.slice(0, 10);
  const positions = positionsForCount(shownCards.length, !!reduceMotion || expanded, mobile, compact, !!reduceMotion);
  const reducedDesktopPositions = positionsForCount(shownCards.length, true, false, false, true);
  const reducedMobilePositions = positionsForCount(shownCards.length, true, true, false, true);
  const reducedCompactPositions = positionsForCount(shownCards.length, true, false, true, true);

  useEffect(() => {
    setHasCards(shownCards.length > 0);
  }, [setHasCards, shownCards.length]);

  useEffect(() => {
    if (!focusedId) touchFocusedRef.current = null;
    setVideoReadyId(null);
    videoRefs.current.forEach((video, id) => {
      if (id !== focusedId || reduceMotion) {
        video.pause();
        video.currentTime = 0;
      } else {
        void video.play().catch(() => undefined);
      }
    });
  }, [focusedId, reduceMotion]);

  if (shownCards.length === 0) return null;
  return (
    <div role="group" aria-label="Featured platform cards" className="absolute inset-0">
      {shownCards.map((card, index) => {
        const focused = focusedId === card.id;
        const title = locale === "fr" ? card.title_fr : card.title_en;
        const alt = locale === "fr" ? card.alt_text_fr : card.alt_text_en;
        const left = positions[index].left;
        const top = positions[index].top;
        const reducedDesktop = reducedDesktopPositions[index];
        const reducedMobile = reducedMobilePositions[index];
        const reducedCompact = reducedCompactPositions[index];
        const cookieMobileTop = (expanded ? MOBILE_COOKIE_SPREAD_TOPS : MOBILE_COOKIE_GATHERED_TOPS)[index];
        const shape = CARD_SHAPES[index];
        return (
          <motion.div
            key={card.id}
            data-hero-card-shell
            className="absolute z-10"
            initial={false}
            animate={{ left: `${left}%`, top: `${top}%`, scale: (reduceMotion ? 1 : focused ? 1.25 : 1) * CARD_SCALES[index] * CARD_SIZE_FACTORS[index], rotate: reduceMotion || mobile ? 0 : positions[index].rotate }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            style={{
              translate: "-50% -50%",
              zIndex: focused ? 40 : 10 + index,
              "--hero-reduced-left": `${reducedDesktop.left}%`,
              "--hero-reduced-top": `${reducedDesktop.top}%`,
              "--hero-reduced-mobile-left": `${reducedMobile.left}%`,
              "--hero-reduced-mobile-top": `${reducedMobile.top}%`,
              "--hero-reduced-compact-left": `${reducedCompact.left}%`,
              "--hero-reduced-compact-top": `${reducedCompact.top}%`,
              "--hero-cookie-mobile-top": `${cookieMobileTop}%`,
            } as React.CSSProperties}
            onFocus={() => { setFocusedId(card.id); if (lastPointerType.current !== "touch") setExpanded(true); }}
          >
            <Link
              href={preview ? "#hero-preview" : card.link_url}
              data-hero-card={card.id}
              aria-label={title}
              onPointerDown={(event) => {
                lastPointerType.current = event.pointerType;
                if (event.pointerType === "touch" && !expanded) event.preventDefault();
              }}
              onClick={(event) => {
                if (preview) { event.preventDefault(); return; }
                if (lastPointerType.current !== "touch") return;
                if (touchFocusedRef.current !== card.id) {
                  event.preventDefault();
                  touchFocusedRef.current = card.id;
                  setFocusedId(card.id);
                } else {
                  touchFocusedRef.current = null;
                }
              }}
              className={`relative block w-full ${shape} touch-manipulation overflow-hidden rounded-xl border bg-white outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 ${focused ? "border-[var(--primary)]" : "border-zinc-200"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={card.poster_url} alt={alt} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
              {card.video_url && (
                <video
                  ref={(node) => { if (node) videoRefs.current.set(card.id, node); else videoRefs.current.delete(card.id); }}
                  src={focused && !reduceMotion ? card.video_url : undefined}
                  muted loop playsInline autoPlay preload="none" aria-hidden="true"
                  onLoadedData={() => setVideoReadyId(card.id)}
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${videoReadyId === card.id ? "opacity-100" : "opacity-0"}`}
                />
              )}
              <span className={`absolute inset-x-0 bottom-0 bg-white/95 px-1.5 py-1 text-center text-[10px] font-semibold leading-tight text-zinc-900 transition-opacity sm:px-2 sm:text-xs ${focused ? "opacity-100" : "opacity-0"}`}>
                {title}
              </span>
            </Link>
          </motion.div>
        );
      })}
    </div>
  );
}

export function HomepageHeroPreview({ cards }: { cards: HomepageHeroCard[] }) {
  return (
    <HomepageHeroShell preview>
      <HeroCardRing cards={cards} />
    </HomepageHeroShell>
  );
}

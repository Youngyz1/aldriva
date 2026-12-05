"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { animate } from "motion/react";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";

type HeroContextValue = {
  preview: boolean;
  setHasDrum: (value: boolean) => void;
  setTurned: (value: boolean) => void;
};

const HeroContext = createContext<HeroContextValue | null>(null);
const ignoreBoolean: (value: boolean) => void = () => {};
const ROWS = 3;
const DESKTOP_COLUMNS = 24;
const PHONE_COLUMNS = 8;

type DrumSlot = { index: number; row: number; column: number; card: HomepageHeroCard; canonical: boolean };
type Gesture = {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  lastX: number;
  lastAt: number;
  velocity: number;
  axis: "pending" | "horizontal" | "vertical";
  captured: boolean;
  moved: boolean;
};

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

function createDrumSlots(cards: HomepageHeroCard[], columns: number): DrumSlot[] {
  const seen = new Set<string>();
  return Array.from({ length: ROWS * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const repeatsAtSeam = cards.length > 1 && columns % cards.length === 1 && column === columns - 1;
    const cardIndex = repeatsAtSeam ? (1 + row * 3) % cards.length : (column + row * 3) % cards.length;
    const card = cards[cardIndex];
    const canonical = !seen.has(card.id);
    seen.add(card.id);
    return { index, row, column, card, canonical };
  });
}

export function HomepageHeroShell({ children, preview = false }: { children: React.ReactNode; preview?: boolean }) {
  const t = useTranslations("Homepage");
  const [hasDrum, setHasDrum] = useState(true);
  const [turned, setTurned] = useState(false);
  const context = useMemo(() => ({ preview, setHasDrum, setTurned }), [preview]);

  return (
    <HeroContext.Provider value={context}>
      <section className="bg-white" aria-labelledby="homepage-hero-title">
        <div data-hero-stage data-hero-empty={!hasDrum ? "true" : undefined} className="relative isolate w-full [container-type:size]">
          {children}
          <p data-hero-hint data-hero-turned={turned ? "true" : undefined} className="pointer-events-none absolute inset-x-0 bottom-5 z-20 text-center text-xs font-medium text-zinc-600">
            <span className="hidden min-[651px]:inline">{t("platformHeroDragHint")}</span>
            <span className="min-[651px]:hidden">{t("platformHeroSwipeHint")}</span>
          </p>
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
  const reducedMotion = usePrefersReducedMotion();
  const context = useContext(HeroContext);
  const preview = context?.preview ?? false;
  const setHasDrum = context?.setHasDrum ?? ignoreBoolean;
  const setTurned = context?.setTurned ?? ignoreBoolean;
  const shownCards = useMemo(() => cards.slice(0, 10), [cards]);
  const [columns, setColumns] = useState(DESKTOP_COLUMNS);
  const slots = useMemo(() => shownCards.length >= 3 ? createDrumSlots(shownCards, columns) : [], [shownCards, columns]);
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [videoReadySlot, setVideoReadySlot] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const angleRef = useRef(0);
  const activeSlotRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(reducedMotion);
  const nodesRef = useRef(new Map<number, HTMLElement>());
  const videoRefs = useRef(new Map<number, HTMLVideoElement>());
  const gestureRef = useRef<Gesture | null>(null);
  const touchFocusedRef = useRef<string | null>(null);
  const pointerTypeRef = useRef("");
  const suppressClickRef = useRef(false);
  const animationRef = useRef<{ stop: () => void } | null>(null);
  const inertiaFrameRef = useRef<number | null>(null);
  const wheelTimerRef = useRef<number | null>(null);
  const wheelVelocityRef = useRef(0);
  const wheelAtRef = useRef<number | null>(null);

  useEffect(() => {
    setHasDrum(shownCards.length >= 3);
  }, [setHasDrum, shownCards.length]);

  useEffect(() => { reducedMotionRef.current = reducedMotion; }, [reducedMotion]);

  const renderDrum = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const bounds = stage.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;
    const mobile = window.matchMedia("(max-width: 650px)").matches;
    const compact = window.matchMedia("(min-width: 651px) and (max-height: 650px)").matches;
    const slotAngle = (Math.PI * 2) / columns;
    const cardWidth = nodesRef.current.get(0)?.offsetWidth ?? bounds.width * (mobile ? 0.27 : 0.132);
    const radius = mobile ? (cardWidth + 8) / Math.sin(slotAngle) : bounds.width * 0.46;
    const parentBounds = stage.parentElement?.getBoundingClientRect() ?? bounds;
    const bar = stage.parentElement?.querySelector<HTMLElement>("[data-hero-bar]");
    const barTop = bar ? bar.getBoundingClientRect().top - parentBounds.top : parentBounds.height;
    const focusedRow = activeSlotRef.current === null ? -1 : Math.floor(activeSlotRef.current / columns);
    const baseCardHeight = nodesRef.current.get(0)?.offsetHeight ?? cardWidth * 4 / 3;
    const rowHeights = Array.from({ length: ROWS }, (_, row) => baseCardHeight * (row === focusedRow && !mobile ? 1.25 : 1));
    const rowGap = mobile || compact ? 8 : 16;
    const desiredHeight = rowHeights.reduce((sum, height) => sum + height, 0) + rowGap * (ROWS - 1);
    const verticalFit = Math.min(1, Math.max(0.1, (barTop - 8) / desiredHeight));
    const fittedHeights = rowHeights.map((height) => height * verticalFit);
    const fittedGap = rowGap * verticalFit;
    const contentHeight = fittedHeights.reduce((sum, height) => sum + height, 0) + fittedGap * (ROWS - 1);
    let rowTop = Math.max(4, (barTop - contentHeight) / 2);
    const rowCenters = fittedHeights.map((height) => {
      const center = rowTop + height / 2;
      rowTop += height + fittedGap;
      return center;
    });

    for (const slot of slots) {
      const node = nodesRef.current.get(slot.index);
      if (!node) continue;
      const theta = slot.column * slotAngle + angleRef.current;
      const face = Math.cos(theta);
      const x = Math.sin(theta) * radius;
      const z = face * radius;
      const scale = 0.72 + ((face + 1) / 2) * 0.28;
      const isActive = activeSlotRef.current === slot.index;
      const focusedScale = scale * (isActive && !mobile ? 1.25 : 1) * verticalFit;
      node.style.transform = `translate3d(${bounds.width / 2 + x}px, ${rowCenters[slot.row]}px, ${z}px) translate(-50%, -50%) rotateY(${theta}rad) scale(${focusedScale})`;
      node.style.opacity = `${0.17 + ((face + 1) / 2) * 0.83}`;
      node.style.zIndex = `${Math.round((face + 1) * 50) + slot.row}`;
      node.style.pointerEvents = face > 0.04 ? "auto" : "none";
      node.dataset.heroFacing = face > 0.04 ? "true" : "false";
    }
  }, [columns, slots]);

  const stopMotion = useCallback(() => {
    animationRef.current?.stop();
    animationRef.current = null;
    if (inertiaFrameRef.current !== null) cancelAnimationFrame(inertiaFrameRef.current);
    inertiaFrameRef.current = null;
    if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = null;
  }, []);

  useEffect(() => {
    if (!reducedMotion) return;
    stopMotion();
    renderDrum();
  }, [reducedMotion, renderDrum, stopMotion]);

  const markTurned = useCallback(() => setTurned(true), [setTurned]);

  const startInertia = useCallback((initialVelocity: number) => {
    if (reducedMotionRef.current || Math.abs(initialVelocity) < 0.00008) return;
    let velocity = initialVelocity;
    let previous = performance.now();
    const coast = (time: number) => {
      const elapsed = Math.min(32, time - previous);
      previous = time;
      angleRef.current += velocity * elapsed;
      velocity *= Math.exp(-elapsed / 175);
      renderDrum();
      if (Math.abs(velocity) > 0.00008) inertiaFrameRef.current = requestAnimationFrame(coast);
      else inertiaFrameRef.current = null;
    };
    inertiaFrameRef.current = requestAnimationFrame(coast);
  }, [renderDrum]);

  const setActive = useCallback((index: number | null) => {
    activeSlotRef.current = index;
    setActiveSlot(index);
    renderDrum();
  }, [renderDrum]);

  const animateTo = useCallback((target: number) => {
    stopMotion();
    if (reducedMotionRef.current) {
      angleRef.current = target;
      renderDrum();
      return;
    }
    animationRef.current = animate(angleRef.current, target, {
      duration: 0.48,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (value) => { angleRef.current = value; renderDrum(); },
      onComplete: () => { animationRef.current = null; },
    });
  }, [renderDrum, stopMotion]);

  const turnToSlot = useCallback((index: number) => {
    markTurned();
    const slotAngle = (Math.PI * 2) / columns;
    const base = -((index % columns) * slotAngle);
    const target = base + Math.round((angleRef.current - base) / (Math.PI * 2)) * Math.PI * 2;
    animateTo(target);
  }, [animateTo, columns, markTurned]);

  const turnBy = useCallback((direction: number) => {
    markTurned();
    animateTo(angleRef.current + direction * ((Math.PI * 2) / columns));
  }, [animateTo, columns, markTurned]);

  useLayoutEffect(() => {
    const updateLayout = () => {
      const stage = stageRef.current;
      if (!stage) return;
      if (window.matchMedia("(max-width: 650px)").matches) {
        setColumns(PHONE_COLUMNS);
      } else {
        const compact = window.matchMedia("(min-width: 651px) and (max-height: 650px)").matches;
        const cardWidth = nodesRef.current.get(0)?.offsetWidth ?? Math.min(stage.clientWidth * 0.132, stage.clientHeight * (compact ? 0.14 : 0.17));
        const radius = stage.clientWidth * 0.46;
        let bestColumns = DESKTOP_COLUMNS;
        let bestScore = Number.POSITIVE_INFINITY;
        for (let candidate = 12; candidate <= 60; candidate += 1) {
          const gap = radius * Math.sin((Math.PI * 2) / candidate) - cardWidth;
          const score = gap < 16 ? 16 - gap : gap > 32 ? gap - 32 : Math.abs(gap - 24);
          if (score < bestScore) { bestScore = score; bestColumns = candidate; }
        }
        setColumns(bestColumns);
      }
      renderDrum();
    };
    updateLayout();
    window.addEventListener("resize", updateLayout);
    return () => window.removeEventListener("resize", updateLayout);
  }, [renderDrum]);

  const handleWheel = useCallback((event: WheelEvent) => {
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerWidth : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    if (Math.abs(deltaX) < 2 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) return;
    event.preventDefault();
    event.stopPropagation();
    stopMotion();
    const stageWidth = stageRef.current?.clientWidth ?? window.innerWidth;
    const angularDelta = (deltaX / stageWidth) * Math.PI * 2 * (5 / 6);
    const now = performance.now();
    const elapsed = Math.max(8, now - (wheelAtRef.current ?? now - 24));
    angleRef.current += angularDelta;
    wheelVelocityRef.current = Math.max(-0.0035, Math.min(0.0035, angularDelta / elapsed));
    wheelAtRef.current = now;
    markTurned();
    renderDrum();
    if (!reducedMotionRef.current) {
      wheelTimerRef.current = window.setTimeout(() => startInertia(wheelVelocityRef.current), 90);
    }
  }, [markTurned, renderDrum, startInertia, stopMotion]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  useEffect(() => {
    if (activeSlot === null) touchFocusedRef.current = null;
    setVideoReadySlot(null);
    videoRefs.current.forEach((video, slotIndex) => {
      if (slotIndex !== activeSlot || reducedMotion) {
        video.pause();
        video.currentTime = 0;
      } else {
        void video.play().catch(() => undefined);
      }
    });
  }, [activeSlot, reducedMotion]);

  useEffect(() => () => stopMotion(), [stopMotion]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || (event.target as HTMLElement).closest("[data-hero-bar]")) return;
    stopMotion();
    pointerTypeRef.current = event.pointerType;
    gestureRef.current = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastAt: performance.now(),
      velocity: 0,
      axis: event.pointerType === "mouse" ? "horizontal" : "pending",
      captured: false,
      moved: false,
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const totalX = event.clientX - gesture.startX;
    const totalY = event.clientY - gesture.startY;
    if (gesture.axis === "pending" && (Math.abs(totalX) > 8 || Math.abs(totalY) > 8)) {
      if (Math.abs(totalY) >= Math.abs(totalX)) {
        gesture.axis = "vertical";
        return;
      }
      gesture.axis = "horizontal";
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.captured = true;
      } catch { /* capture can fail after a browser scroll */ }
    }
    if (gesture.axis !== "horizontal") return;
    const delta = event.clientX - gesture.lastX;
    const now = performance.now();
    const elapsed = Math.max(1, now - gesture.lastAt);
    if (Math.abs(totalX) > 5) {
      gesture.moved = true;
      suppressClickRef.current = true;
      if (!gesture.captured) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          gesture.captured = true;
        } catch { /* capture can fail after a browser scroll */ }
      }
    }
    const angularDelta = (delta / Math.max(1, event.currentTarget.clientWidth)) * Math.PI * 2;
    angleRef.current += angularDelta;
    gesture.velocity = Math.max(-0.0035, Math.min(0.0035, angularDelta / elapsed));
    gesture.lastX = event.clientX;
    gesture.lastAt = now;
    renderDrum();
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (gesture.moved) {
      markTurned();
      if (!reducedMotionRef.current) {
        startInertia(gesture.velocity);
      } else renderDrum();
      window.setTimeout(() => { suppressClickRef.current = false; }, 0);
    }
    if (gesture.captured && event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      turnBy(event.key === "ArrowRight" ? -1 : 1);
    }
  };

  if (shownCards.length < 3) return null;

  return (
    <div
      ref={stageRef}
      role="group"
      aria-label={locale === "fr" ? "Cartes à explorer" : "Explore featured cards"}
      data-hero-drum
      className="absolute inset-0 select-none [transform-style:preserve-3d]"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      onPointerLeave={() => { if (pointerTypeRef.current === "mouse" && !gestureRef.current) setActive(null); }}
    >
      {slots.map((slot) => {
        const { card, index, canonical } = slot;
        const title = locale === "fr" ? card.title_fr : card.title_en;
        const alt = locale === "fr" ? card.alt_text_fr : card.alt_text_en;
        const content = (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={card.poster_url} alt={canonical ? alt : ""} draggable={false} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
            {canonical && card.video_url && (
              <video
                ref={(node) => { if (node) videoRefs.current.set(index, node); else videoRefs.current.delete(index); }}
                src={activeSlot === index && !reducedMotion ? card.video_url : undefined}
                muted loop playsInline autoPlay preload="none" aria-hidden="true"
                onLoadedData={() => setVideoReadySlot(index)}
                className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${videoReadySlot === index ? "opacity-100" : "opacity-0"}`}
              />
            )}
            <span aria-hidden={!canonical} className={`absolute inset-x-0 bottom-0 bg-white/95 px-1.5 py-1 text-center text-[10px] font-semibold leading-tight text-zinc-900 transition-opacity sm:px-2 sm:text-xs ${activeSlot === index ? "opacity-100" : "opacity-0"}`}>
              {title}
            </span>
          </>
        );
        const cardClass = "relative block h-full w-full touch-manipulation overflow-hidden rounded-xl border border-zinc-200 bg-white outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2";

        return (
          <div
            key={`${index}-${card.id}`}
            ref={(node) => { if (node) nodesRef.current.set(index, node); else nodesRef.current.delete(index); }}
            data-hero-card-shell
            data-hero-card={card.id}
            data-hero-canonical={canonical ? "true" : "false"}
            aria-hidden={canonical ? undefined : true}
            className="absolute left-0 top-0 aspect-[3/4] w-[min(13.2cqw,17cqh)] overflow-visible [backface-visibility:hidden]"
            style={{ transform: "translate(-50%, -50%)", opacity: 0.17, pointerEvents: "none" }}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") setActive(index); }}
            onPointerLeave={(event) => { if (event.pointerType === "mouse" && activeSlotRef.current === index) setActive(null); }}
            onFocus={() => { if (canonical) { setActive(index); turnToSlot(index); } }}
          >
            <Link
              href={preview ? "#hero-preview" : card.link_url}
              aria-label={title}
              aria-hidden={canonical ? undefined : true}
              tabIndex={canonical ? undefined : -1}
              onPointerDown={(event) => { pointerTypeRef.current = event.pointerType; }}
              onClick={(event) => {
                if (suppressClickRef.current) {
                  event.preventDefault();
                  event.stopPropagation();
                  suppressClickRef.current = false;
                  return;
                }
                if (preview) { event.preventDefault(); return; }
                if (pointerTypeRef.current === "touch" && event.detail > 0) {
                  const touchKey = `${card.id}:${index}`;
                  if (touchFocusedRef.current !== touchKey) {
                    event.preventDefault();
                    touchFocusedRef.current = touchKey;
                    setActive(index);
                    turnToSlot(index);
                  } else touchFocusedRef.current = null;
                }
              }}
              className={cardClass}
            >
              {content}
            </Link>
          </div>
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

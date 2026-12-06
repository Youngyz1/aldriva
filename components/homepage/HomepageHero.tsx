"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { IconPlus as Plus } from "@tabler/icons-react";
import { animate } from "motion/react";
import { clearHeroResumeTimer, restartHeroResumeTimer } from "./hero-drum-auto-resume.mjs";
import type { HomepageHeroCard } from "@/lib/homepage-hero-cards";

type HeroContextValue = {
  preview: boolean;
  setHasDrum: (value: boolean) => void;
  setTurned: (value: boolean) => void;
};

const HeroContext = createContext<HeroContextValue | null>(null);
const ignoreBoolean: (value: boolean) => void = () => {};
const PHONE_ROWS = 3;
const DESKTOP_ROWS = 2;
const INITIAL_COLUMNS = 24;
const AUTO_TURN_DURATION_MS = 60_000;
const AUTO_RESUME_DELAY_MS = 4_000;
const heroResumeTimers = {
  setTimeout: (callback: () => void, delayMs: number) => window.setTimeout(callback, delayMs),
  clearTimeout: (timer: number) => window.clearTimeout(timer),
};

function cardType(url: string, locale: string) {
  const fr = locale === "fr";
  if (url.startsWith("/events/")) return fr ? "Événement" : "Event";
  if (url.startsWith("/fundraisers/")) return fr ? "Collecte" : "Fundraiser";
  if (url.startsWith("/businesses/")) return fr ? "Entreprise" : "Business";
  return null;
}

type DrumSlot = { index: number; row: number; column: number; card: HomepageHeroCard; canonical: boolean; openCard: boolean };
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

function measureDrum(width: number, height: number) {
  const phone = width <= 650;
  const rowGap = phone ? 10 : 14;
  const columnGap = phone ? 10 : 24;
  const rows = phone ? PHONE_ROWS : DESKTOP_ROWS;
  const fitHeight = (height - 16 - rowGap * (rows - 1)) / rows;
  const cardHeight = Math.min(fitHeight, phone ? (width * 0.38) / 0.75 : 340);
  const radius = width * (phone ? 0.57 : 0.52);
  return { cardWidth: cardHeight * 0.75, cardHeight, rowGap, columnGap, radius, rows };
}

function isLegacyAdvertiseLink(value: string) {
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed, "https://aldriva.com");
    const path = parsed.pathname.replace(/\/+$/, "").toLowerCase() || "/";
    const isAldrivaHost = parsed.hostname === "aldriva.com" || parsed.hostname.endsWith(".aldriva.com");
    return path === "/advertise" && isAldrivaHost;
  } catch {
    return false;
  }
}

function isInitialFrontGroupSlot(index: number, columns: number) {
  const column = index % columns;
  return Math.cos((column * Math.PI * 2) / columns) > 0.04;
}

function areDrumSlotsAdjacent(left: number, right: number, columns: number) {
  const leftRow = Math.floor(left / columns);
  const rightRow = Math.floor(right / columns);
  const rowDistance = Math.abs(leftRow - rightRow);
  const leftColumn = left % columns;
  const rightColumn = right % columns;
  const directColumnDistance = Math.abs(leftColumn - rightColumn);
  const columnDistance = Math.min(directColumnDistance, columns - directColumnDistance);
  return rowDistance <= 1 && columnDistance <= 1;
}

function getOpenAdSlotIndices(columns: number, rows: number) {
  const total = columns * rows;
  const targetCount = Math.floor(total / 8);
  if (targetCount === 0) return new Set<number>();

  const allIndices = Array.from({ length: total }, (_, index) => index);
  const targetIndices = Array.from(
    { length: targetCount },
    (_, index) => Math.floor(((index + 0.5) * total) / targetCount)
  );
  const selected: number[] = [];
  let frontGroupCount = 0;

  const canSelect = (candidate: number) =>
    !selected.includes(candidate) &&
    !selected.some((index) => areDrumSlotsAdjacent(index, candidate, columns)) &&
    (!isInitialFrontGroupSlot(candidate, columns) || frontGroupCount === 0);

  for (const target of targetIndices) {
    const candidates = [...allIndices].sort((left, right) => {
      const distance = Math.abs(left - target) - Math.abs(right - target);
      if (distance !== 0) return distance;
      const frontPreference = Number(isInitialFrontGroupSlot(left, columns)) - Number(isInitialFrontGroupSlot(right, columns));
      return frontPreference || left - right;
    });
    const candidate = candidates.find(canSelect);
    if (candidate !== undefined) {
      selected.push(candidate);
      if (isInitialFrontGroupSlot(candidate, columns)) frontGroupCount += 1;
    }
  }

  if (selected.length < targetCount) {
    const fallback = [...allIndices].sort((left, right) => {
      const leftDistance = Math.min(...targetIndices.map((target) => Math.abs(left - target)));
      const rightDistance = Math.min(...targetIndices.map((target) => Math.abs(right - target)));
      return leftDistance - rightDistance || Number(isInitialFrontGroupSlot(left, columns)) - Number(isInitialFrontGroupSlot(right, columns)) || left - right;
    });
    for (const candidate of fallback) {
      if (!canSelect(candidate)) continue;
      selected.push(candidate);
      if (isInitialFrontGroupSlot(candidate, columns)) frontGroupCount += 1;
      if (selected.length === targetCount) break;
    }
  }

  return new Set(selected);
}

function createDrumSlots(cards: HomepageHeroCard[], columns: number, rows: number, openCard: HomepageHeroCard | null): DrumSlot[] {
  const seen = new Set<string>();
  const openIndices = openCard ? getOpenAdSlotIndices(columns, rows) : new Set<number>();
  return Array.from({ length: rows * columns }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const repeatsAtSeam = cards.length > 1 && columns % cards.length === 1 && column === columns - 1;
    const cardIndex = repeatsAtSeam ? ((cards.length >= 7 ? 5 : 1) + row * 3) % cards.length : (column + row * 3) % cards.length;
    const open = openIndices.has(index);
    const card = open ? openCard! : cards[cardIndex];
    const canonical = !seen.has(card.id);
    seen.add(card.id);
    return { index, row, column, card, canonical, openCard: open };
  });
}

export function HomepageHeroShell({ children, preview = false }: { children: React.ReactNode; preview?: boolean }) {
  const t = useTranslations("Homepage");
  const [hasDrum, setHasDrum] = useState(true);
  const [turned, setTurned] = useState(false);
  const context = useMemo(() => ({ preview, setHasDrum, setTurned }), [preview]);

  return (
    <HeroContext.Provider value={context}>
      <section data-homepage-hero={!preview ? "true" : undefined} className="bg-white" aria-labelledby="homepage-hero-title">
        <div data-hero-stage data-hero-empty={!hasDrum ? "true" : undefined} className="relative isolate w-full">
          {children}
        </div>
        <div
          data-hero-actions
          aria-hidden={!preview ? true : undefined}
          className={preview ? "relative z-40 flex flex-col items-center gap-2 px-3 py-2" : "h-0 overflow-hidden"}
        >
          {preview && (
            <p data-hero-hint data-hero-turned={turned ? "true" : undefined} className="pointer-events-none text-center text-xs font-medium text-zinc-600">
              <span className="hidden min-[651px]:inline">{t("platformHeroDragHint")}</span>
              <span className="min-[651px]:hidden">{t("platformHeroSwipeHint")}</span>
            </p>
          )}
        </div>

        <div data-hero-copy className="mx-auto max-w-4xl px-4 pb-2 pt-12 text-center sm:px-6 sm:pb-2 sm:pt-16">
          <h1 id="homepage-hero-title" className="text-balance text-3xl font-semibold leading-[1.08] tracking-tight text-zinc-950 sm:text-5xl lg:text-5xl max-[650px]:text-[2rem]">
            {t("platformHeroLead")} <span className="text-[var(--primary)]">{t("platformHeroAccent")}</span>
          </h1>
          <p className="mx-auto mt-2 max-w-2xl text-pretty text-sm leading-6 text-zinc-600 sm:mt-3 sm:text-base sm:leading-7 max-[650px]:mt-1 max-[650px]:text-[0.875rem] max-[650px]:leading-5">
            {t("platformHeroDescription")}
          </p>
        </div>

        <div data-hero-cta className="relative z-40 flex justify-center px-3 pt-1">
          <div data-hero-bar className="pointer-events-none flex w-full justify-center px-3">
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
      </section>

      {preview && (
        <nav aria-label={t("audienceLabel")} className="mx-auto grid max-w-6xl gap-3 px-3 pb-6 sm:grid-cols-2 sm:px-6 lg:px-8">
          <Link href="/signup" className="flex min-h-14 items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-sm font-semibold text-zinc-800 transition hover:border-[var(--primary)] hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
            <span>{t("audienceBusiness")}</span><span aria-hidden="true" className="text-lg text-[var(--primary)]">→</span>
          </Link>
          <Link href="/events" className="flex min-h-14 items-center justify-between rounded-xl border border-zinc-200 px-4 py-3 text-sm font-semibold text-zinc-800 transition hover:border-[var(--primary)] hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]">
            <span>{t("audienceDiscover")}</span><span aria-hidden="true" className="text-lg text-[var(--primary)]">→</span>
          </Link>
        </nav>
      )}
      {preview && <p className="mx-auto max-w-6xl px-3 pb-3 text-xs text-zinc-500">Admin preview · card links are not followed</p>}
    </HeroContext.Provider>
  );
}

export function HeroCardRing({ cards }: { cards: HomepageHeroCard[] }) {
  const locale = useLocale();
  const t = useTranslations("Homepage");
  const reducedMotion = usePrefersReducedMotion();
  const context = useContext(HeroContext);
  const preview = context?.preview ?? false;
  const setHasDrum = context?.setHasDrum ?? ignoreBoolean;
  const setTurned = context?.setTurned ?? ignoreBoolean;
  const shownCards = useMemo(() => cards.filter((card) => !isLegacyAdvertiseLink(card.link_url)).slice(0, 30), [cards]);
  const [columns, setColumns] = useState(INITIAL_COLUMNS);
  const [rows, setRows] = useState(DESKTOP_ROWS);
  const openCard = useMemo<HomepageHeroCard | null>(() => shownCards.length >= 3 && shownCards.length < 30 ? {
    id: "open-advertising",
    slot: 0,
    kind: "media",
    record_id: null,
    title_en: t("platformHeroOpenCardText"),
    title_fr: t("platformHeroOpenCardText"),
    alt_text_en: t("platformHeroOpenCardAccessibleName"),
    alt_text_fr: t("platformHeroOpenCardAccessibleName"),
    poster_url: "",
    video_url: null,
    link_url: "/advertise",
    is_active: true,
    starts_at: null,
    ends_at: null,
  } : null, [shownCards.length, t]);
  const slots = useMemo(() => shownCards.length >= 3 ? createDrumSlots(shownCards, columns, rows, openCard) : [], [shownCards, columns, rows, openCard]);
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [saveData, setSaveData] = useState(true);
  const stageRef = useRef<HTMLDivElement>(null);
  const angleRef = useRef(0);
  const rowAnglesRef = useRef<number[]>([]);
  const activeSlotRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(reducedMotion);
  const videoAllowedRef = useRef(false);
  const nodesRef = useRef(new Map<number, HTMLElement>());
  const videoRefs = useRef(new Map<number, HTMLVideoElement>());
  const gestureRef = useRef<Gesture | null>(null);
  const touchFocusedRef = useRef<string | null>(null);
  const touchSelectionRef = useRef(false);
  const pointerTypeRef = useRef("");
  const suppressClickRef = useRef(false);
  const animationRef = useRef<{ stop: () => void } | null>(null);
  const inertiaFrameRef = useRef<number | null>(null);
  const wheelTimerRef = useRef<number | null>(null);
  const wheelVelocityRef = useRef(0);
  const wheelAtRef = useRef<number | null>(null);
  const autoRotateFrameRef = useRef<number | null>(null);
  const autoResumeTimerRef = useRef<number | null>(null);
  const autoPauseUntilRef = useRef(0);
  const hoverPauseRef = useRef(false);
  const focusPauseRef = useRef(false);
  const heroVisibleRef = useRef(false);

  useEffect(() => {
    setHasDrum(shownCards.length >= 3);
  }, [setHasDrum, shownCards.length]);

  useEffect(() => { reducedMotionRef.current = reducedMotion; }, [reducedMotion]);

  useEffect(() => {
    type NetworkInformationLike = EventTarget & { saveData?: boolean };
    const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
    const update = () => setSaveData(connection?.saveData === true);
    update();
    connection?.addEventListener("change", update);
    return () => connection?.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    videoAllowedRef.current = !reducedMotion && !saveData;
  }, [reducedMotion, saveData]);

  const renderDrum = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (width === 0 || height === 0) return;
    const { cardWidth, cardHeight, rowGap, radius, rows: rowCount } = measureDrum(width, height);
    if (rowAnglesRef.current.length !== rowCount) {
      rowAnglesRef.current = Array.from({ length: rowCount }, (_, row) => rowAnglesRef.current[row] ?? 0);
    }
    const slotAngle = (Math.PI * 2) / columns;
    const top = (height - (cardHeight * rowCount + rowGap * (rowCount - 1))) / 2;

    for (const slot of slots) {
      const node = nodesRef.current.get(slot.index);
      if (!node) continue;
      const theta = slot.column * slotAngle + angleRef.current + (rowAnglesRef.current[slot.row] ?? 0);
      const face = Math.cos(theta);
      const front = face > 0.04;
      const x = width / 2 + Math.sin(theta) * radius - cardWidth / 2;
      const y = top + slot.row * (cardHeight + rowGap);
      const scale = 0.84 + Math.max(0, face) * 0.16;
      node.style.width = `${cardWidth}px`;
      node.style.height = `${cardHeight}px`;
      node.style.transform = `translate(${x}px, ${y}px) perspective(900px) rotateY(${Math.sin(theta) * 55}deg) scale(${scale})`;
      node.style.opacity = front ? `${0.45 + face * 0.55}` : "0";
      node.style.zIndex = activeSlotRef.current === slot.index ? "200" : `${Math.round((face + 1) * 50)}`;
      node.style.pointerEvents = front ? "auto" : "none";
      node.dataset.heroFacing = front ? "true" : "false";
      node.dataset.heroNamed = face > 0.6 ? "true" : "false";
    }

    const videoLimit = width <= 650 ? 1 : 3;
    const frontVideos = new Map<string, { index: number; url: string; face: number }>();
    for (const slot of slots) {
      if (!slot.card.video_url) continue;
      const face = Math.cos(slot.column * slotAngle + angleRef.current + (rowAnglesRef.current[slot.row] ?? 0));
      if (face <= 0.2) continue;
      const current = frontVideos.get(slot.card.id);
      if (!current || face > current.face) {
        frontVideos.set(slot.card.id, { index: slot.index, url: slot.card.video_url, face });
      }
    }
    const desiredVideos = new Map(
      [...frontVideos.values()]
        .sort((a, b) => b.face - a.face)
        .slice(0, videoLimit)
        .map(({ index, url }) => [index, url]),
    );
    for (const slot of slots) {
      const video = videoRefs.current.get(slot.index);
      if (!video) continue;
      const desiredUrl = videoAllowedRef.current ? desiredVideos.get(slot.index) : undefined;
      if (desiredUrl) {
        if (video.dataset.heroVideoSrc !== desiredUrl) {
          video.pause();
          video.dataset.heroVideoSrc = desiredUrl;
          delete video.dataset.heroVideoBlocked;
          delete video.dataset.heroVideoRequested;
          video.src = desiredUrl;
          video.style.opacity = "0";
          video.load();
        }
        if (video.paused && !video.dataset.heroVideoRequested && !video.dataset.heroVideoBlocked) {
          video.dataset.heroVideoRequested = "true";
          void video.play().then(
            () => { delete video.dataset.heroVideoRequested; },
            () => { delete video.dataset.heroVideoRequested; video.dataset.heroVideoBlocked = "true"; },
          );
        }
      } else if (video.dataset.heroVideoSrc) {
        video.pause();
        video.removeAttribute("src");
        delete video.dataset.heroVideoSrc;
        delete video.dataset.heroVideoBlocked;
        delete video.dataset.heroVideoRequested;
        video.currentTime = 0;
        video.style.opacity = "0";
        video.load();
      }
    }
  }, [columns, slots]);
  const renderDrumRef = useRef<() => void>(() => {});
  useLayoutEffect(() => { renderDrumRef.current = renderDrum; }, [renderDrum]);

  const stopAutoRotate = useCallback(() => {
    if (autoRotateFrameRef.current !== null) cancelAnimationFrame(autoRotateFrameRef.current);
    autoRotateFrameRef.current = null;
  }, []);

  const startAutoRotate = useCallback(() => {
    if (autoRotateFrameRef.current !== null || reducedMotionRef.current || gestureRef.current ||
        document.visibilityState !== "visible" || !heroVisibleRef.current ||
        hoverPauseRef.current || focusPauseRef.current || performance.now() < autoPauseUntilRef.current) return;
    let previous = performance.now();
    const tick = (now: number) => {
      autoRotateFrameRef.current = null;
      if (reducedMotionRef.current || gestureRef.current || document.visibilityState !== "visible" ||
          !heroVisibleRef.current || hoverPauseRef.current || focusPauseRef.current ||
          now < autoPauseUntilRef.current) return;
      const elapsed = Math.min(64, Math.max(0, now - previous));
      previous = now;
      const rowAngles = rowAnglesRef.current;
      const radiansPerMs = (Math.PI * 2) / AUTO_TURN_DURATION_MS;
      for (let row = 0; row < rowAngles.length; row += 1) {
        rowAngles[row] += (row % 2 === 0 ? 1 : -1) * radiansPerMs * elapsed;
      }
      renderDrumRef.current();
      autoRotateFrameRef.current = requestAnimationFrame(tick);
    };
    autoRotateFrameRef.current = requestAnimationFrame(tick);
  }, []);

  const pauseAutoRotate = useCallback(() => {
    autoPauseUntilRef.current = performance.now() + AUTO_RESUME_DELAY_MS;
    stopAutoRotate();
    restartHeroResumeTimer(autoResumeTimerRef, () => {
      autoPauseUntilRef.current = 0;
      hoverPauseRef.current = false;
      focusPauseRef.current = false;
      if (touchSelectionRef.current) {
        touchSelectionRef.current = false;
        touchFocusedRef.current = null;
        activeSlotRef.current = null;
        setActiveSlot(null);
        renderDrumRef.current();
      }
      startAutoRotate();
    }, AUTO_RESUME_DELAY_MS, heroResumeTimers);
  }, [startAutoRotate, stopAutoRotate]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") startAutoRotate();
      else stopAutoRotate();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    if (typeof IntersectionObserver === "undefined") {
      heroVisibleRef.current = true;
      startAutoRotate();
      return () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        stopAutoRotate();
        clearHeroResumeTimer(autoResumeTimerRef, heroResumeTimers);
      };
    }
    const observer = new IntersectionObserver(([entry]) => {
      heroVisibleRef.current = entry.isIntersecting;
      if (entry.isIntersecting) startAutoRotate();
      else stopAutoRotate();
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopAutoRotate();
      clearHeroResumeTimer(autoResumeTimerRef, heroResumeTimers);
    };
  }, [startAutoRotate, stopAutoRotate]);

  useEffect(() => {
    if (reducedMotion) stopAutoRotate();
    else startAutoRotate();
  }, [reducedMotion, startAutoRotate, stopAutoRotate]);

  const stopMotion = useCallback(() => {
    animationRef.current?.stop();
    animationRef.current = null;
    if (inertiaFrameRef.current !== null) cancelAnimationFrame(inertiaFrameRef.current);
    inertiaFrameRef.current = null;
    if (wheelTimerRef.current !== null) window.clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = null;
  }, []);

  useEffect(() => {
    if (reducedMotion) stopMotion();
    renderDrum();
  }, [reducedMotion, saveData, renderDrum, stopMotion]);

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
      else {
        inertiaFrameRef.current = null;
        pauseAutoRotate();
      }
    };
    inertiaFrameRef.current = requestAnimationFrame(coast);
  }, [pauseAutoRotate, renderDrum]);

  const setActive = useCallback((index: number | null) => {
    pauseAutoRotate();
    if (index === null) touchSelectionRef.current = false;
    activeSlotRef.current = index;
    setActiveSlot(index);
    renderDrum();
  }, [pauseAutoRotate, renderDrum]);

  const clearInteractionPauses = useCallback(() => {
    hoverPauseRef.current = false;
    focusPauseRef.current = false;
    touchSelectionRef.current = false;
    touchFocusedRef.current = null;
    activeSlotRef.current = null;
    setActiveSlot(null);
    renderDrum();
    pauseAutoRotate();
  }, [pauseAutoRotate, renderDrum]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onPointerDownOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !stage.contains(event.target)) clearInteractionPauses();
    };
    const onPointerUpOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !stage.contains(event.target)) clearInteractionPauses();
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearInteractionPauses();
    };
    document.addEventListener("pointerdown", onPointerDownOutside, true);
    document.addEventListener("pointerup", onPointerUpOutside, true);
    document.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDownOutside, true);
      document.removeEventListener("pointerup", onPointerUpOutside, true);
      document.removeEventListener("keydown", onEscape, true);
    };
  }, [clearInteractionPauses]);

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
      onComplete: () => { animationRef.current = null; renderDrum(); },
    });
  }, [renderDrum, stopMotion]);

  const turnToSlot = useCallback((index: number) => {
    pauseAutoRotate();
    markTurned();
    const slotAngle = (Math.PI * 2) / columns;
    const rowAngle = rowAnglesRef.current[Math.floor(index / columns)] ?? 0;
    const base = -((index % columns) * slotAngle) - rowAngle;
    const target = base + Math.round((angleRef.current - base) / (Math.PI * 2)) * Math.PI * 2;
    animateTo(target);
  }, [animateTo, columns, markTurned, pauseAutoRotate]);

  const turnBy = useCallback((direction: number) => {
    pauseAutoRotate();
    markTurned();
    animateTo(angleRef.current + direction * ((Math.PI * 2) / columns));
  }, [animateTo, columns, markTurned, pauseAutoRotate]);

  useLayoutEffect(() => {
    const updateLayout = () => {
      const stage = stageRef.current;
      const stageBox = stage?.parentElement;
      if (!stage || !stageBox) return;
      const actions = stageBox.nextElementSibling as HTMLElement | null;
      const stageTop = stageBox.getBoundingClientRect().top + window.scrollY;
      const available = window.innerHeight - stageTop - (actions?.offsetHeight ?? 0);
      stageBox.style.height = `${preview ? 420 : Math.max(360, available)}px`;
      const { cardWidth, columnGap, radius, rows: rowCount } = measureDrum(stage.clientWidth, stage.clientHeight);
      setRows(rowCount);
      setColumns(Math.max(8, Math.round((Math.PI * 2 * radius) / (cardWidth + columnGap))));
      renderDrumRef.current();
    };
    let lastWidth = window.innerWidth;
    const onResize = () => {
      const width = window.innerWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      updateLayout();
    };
    const onOrientationChange = () => {
      lastWidth = window.innerWidth;
      updateLayout();
    };
    updateLayout();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onOrientationChange);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onOrientationChange);
    };
  }, [preview]);

  const handleWheel = useCallback((event: WheelEvent) => {
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? window.innerWidth : 1;
    const deltaX = event.deltaX * unit;
    const deltaY = event.deltaY * unit;
    if (Math.abs(deltaX) < 2 || Math.abs(deltaX) <= Math.abs(deltaY) * 1.2) return;
    pauseAutoRotate();
    event.preventDefault();
    event.stopPropagation();
    stopMotion();
    const stageWidth = stageRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const angularDelta = (deltaX / stageWidth) * Math.PI * 2 * (5 / 6);
    const now = performance.now();
    const elapsed = Math.max(8, now - (wheelAtRef.current ?? now - 24));
    angleRef.current += angularDelta;
    wheelVelocityRef.current = Math.max(-0.0035, Math.min(0.0035, angularDelta / elapsed));
    wheelAtRef.current = now;
    markTurned();
    renderDrum();
    wheelTimerRef.current = window.setTimeout(() => {
      wheelTimerRef.current = null;
      pauseAutoRotate();
      if (!reducedMotionRef.current) startInertia(wheelVelocityRef.current);
    }, 90);
  }, [markTurned, pauseAutoRotate, renderDrum, startInertia, stopMotion]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  useEffect(() => {
    if (activeSlot === null) touchFocusedRef.current = null;
  }, [activeSlot]);

  useEffect(() => () => stopMotion(), [stopMotion]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || (event.target as HTMLElement).closest("[data-hero-bar]")) return;
    focusPauseRef.current = false;
    pauseAutoRotate();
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
    if (!gesture || gesture.pointerId !== event.pointerId) {
      if (event.pointerType === "mouse") {
        hoverPauseRef.current = true;
        pauseAutoRotate();
      }
      return;
    }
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
      if (activeSlotRef.current !== null) setActive(null);
      if (!gesture.captured) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          gesture.captured = true;
        } catch { /* capture can fail after a browser scroll */ }
      }
    }
    const angularDelta = (delta / Math.max(1, event.currentTarget.getBoundingClientRect().width)) * Math.PI * 2;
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
    pauseAutoRotate();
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
    if (event.key === "Escape") {
      clearInteractionPauses();
      return;
    }
    if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
      focusPauseRef.current = true;
    }
    pauseAutoRotate();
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
      className="absolute inset-0 select-none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") {
          hoverPauseRef.current = true;
          pauseAutoRotate();
        }
      }}
      onKeyDown={handleKeyDown}
      onKeyUp={() => pauseAutoRotate()}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") {
          clearInteractionPauses();
        }
      }}
      onFocusCapture={(event) => {
        focusPauseRef.current = event.target instanceof HTMLElement && event.target.matches(":focus-visible");
        pauseAutoRotate();
      }}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        focusPauseRef.current = event.currentTarget.contains(next as Node | null)
          && next instanceof HTMLElement && next.matches(":focus-visible");
        pauseAutoRotate();
      }}
    >
      {slots.map((slot) => {
        const { card, index, canonical, openCard: isOpenCard } = slot;
        const title = locale === "fr" ? card.title_fr : card.title_en;
        const alt = locale === "fr" ? card.alt_text_fr : card.alt_text_en;
        const type = isOpenCard ? t("platformHeroOpenCardType") : cardType(card.link_url, locale);
        const content = (
          <>
            {isOpenCard ? (
              <span data-hero-open-content aria-hidden="true">
                <Plus size={28} stroke={2} />
              </span>
            ) : (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={card.poster_url} alt={canonical ? alt : ""} draggable={false} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                {card.video_url && (
                  <video
                    ref={(node) => {
                      if (node) {
                        videoRefs.current.set(index, node);
                      } else videoRefs.current.delete(index);
                    }}
                    muted loop playsInline preload="none" aria-hidden="true"
                    onLoadedData={(event) => { event.currentTarget.style.opacity = "1"; }}
                    onError={(event) => { event.currentTarget.style.opacity = "0"; event.currentTarget.dataset.heroVideoBlocked = "true"; }}
                    style={{ opacity: 0 }}
                    className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
                  />
                )}
              </>
            )}
            <span data-hero-label aria-hidden="true">
              <span data-hero-label-text>
                {type && <span data-hero-label-type>{type}</span>}
                <span data-hero-label-name>{title}</span>
              </span>
              <span data-hero-label-arrow>→</span>
            </span>
          </>
        );
        const cardClass = "relative block h-full w-full touch-manipulation overflow-hidden rounded-xl border border-zinc-200 bg-white outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]";

        return (
          <div
            key={`${index}-${card.id}`}
            ref={(node) => { if (node) nodesRef.current.set(index, node); else nodesRef.current.delete(index); }}
            data-hero-card-shell
            data-hero-card={card.id}
            data-hero-open-card={isOpenCard ? "true" : undefined}
            data-hero-row={slot.row === 0 ? 0 : slot.row === rows - 1 ? 2 : 1}
            data-hero-active={activeSlot === index ? "true" : "false"}
            data-hero-canonical={canonical ? "true" : "false"}
            aria-hidden={canonical ? undefined : true}
            className="absolute left-0 top-0"
            style={{ transform: "translate(-50%, -50%)", opacity: 0.17, pointerEvents: "none" }}
            onPointerEnter={(event) => { if (event.pointerType === "mouse" && !gestureRef.current?.moved) setActive(index); }}
            onPointerLeave={(event) => { if (event.pointerType === "mouse" && activeSlotRef.current === index) setActive(null); }}
            onFocus={(event) => { if (canonical && event.target.matches(":focus-visible")) { setActive(index); turnToSlot(index); } }}
          >
            <Link
              href={preview ? "#hero-preview" : card.link_url}
              rel={/^https?:\/\//i.test(card.link_url) ? "noopener noreferrer" : undefined}
              aria-label={isOpenCard ? t("platformHeroOpenCardAccessibleName") : title}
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
                    touchSelectionRef.current = true;
                    setActive(index);
                    turnToSlot(index);
                  } else {
                    touchFocusedRef.current = null;
                    touchSelectionRef.current = false;
                    pauseAutoRotate();
                  }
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

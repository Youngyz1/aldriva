/**
 * Receipt Printer. Designed & built by Aakash Mehra.
 * Adapted for Aldriva.
 *
 * A thermal printer seen from above, its paper slot facing down the screen. Press the red PRINT
 * button and the feed motor whirs while a receipt drops smoothly out of the slot, header first.
 * The paper is one continuous strip. Pull the strip (down or sideways) and it tears off along a
 * zigzag edge and flies away.
 *
 * Every size is a multiple of --u, so the whole thing scales with its container. Sounds are
 * synthesized with WebAudio, so there are no asset files.
 */
"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  MotionConfig,
  animate,
  motion,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "motion/react";
import { IconVolume, IconVolumeOff } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { BRAND } from "@/config/branding";
import type { ReceiptContent } from "@/lib/rental/receipt-content";
import type { ReceiptPrinterLabels } from "./receiptPrinterLabels";
import { usePrefersReducedMotion } from "./usePrefersReducedMotion";
import {
  PRINTER_H,
  SLOT_OFFSET_FROM_PRINTER_TOP,
  STAGE_TOP_MARGIN,
  STAGE_W,
  printerTopUnits,
  slotYUnits,
  unitFromWidth,
} from "@/lib/receipt/printer-geometry";

export type AnimatedReceiptPrinterProps = {
  content: ReceiptContent | null;
  labels: ReceiptPrinterLabels;
  onTear: () => void;
  onTorn?: () => void;
  soundDefaultEnabled?: boolean;
  loadingHint?: string;
  className?: string;
};

/** One design unit. The stage is 440 units wide; height is derived from paper. */
const u = (n: number) => `calc(var(--u) * ${n})`;
const PAPER_W = 340;
const PAPER_X = (STAGE_W - PAPER_W) / 2;

type Phase = "idle" | "printing" | "printed" | "tearing";

const fs = (n: number) => `max(11px, calc(var(--u) * ${n}))`;

export function AnimatedReceiptPrinter({
  content,
  labels,
  onTear,
  onTorn,
  soundDefaultEnabled = false,
  loadingHint,
  className,
}: AnimatedReceiptPrinterProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>("idle");
  const [hasPaper, setHasPaper] = useState(false);
  const [flying, setFlying] = useState(
    null as null | {
      x: number;
      y: number;
      vx: number;
      vy: number;
    },
  );
  const [pressed, setPressed] = useState(false);
  const [tearPressed, setTearPressed] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(soundDefaultEnabled);
  const [unit, setUnit] = useState<number | null>(null);
  const [paperHeightPx, setPaperHeightPx] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const feeding = useRef<null | { stop: () => void }>(null);
  const tearFiredRef = useRef(false);
  const tornFiredRef = useRef(false);
  const onTearRef = useRef(onTear);
  const onTornRef = useRef(onTorn);
  const pressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const printTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tearPressTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onTearRef.current = onTear;
    onTornRef.current = onTorn;
  }, [onTear, onTorn]);

  const frac = useMotionValue(0);
  const pullX = useMotionValue(0);
  const pullY = useMotionValue(0);
  const pullR = useTransform(pullX, (x) => x * 0.04);
  const drag = useRef(
    null as null | {
      x0: number;
      y0: number;
      lx: number;
      ly: number;
      lt: number;
      vx: number;
      vy: number;
    },
  );

  const paperHeightUnits = unit && paperHeightPx > 0 ? paperHeightPx / unit : 0;
  const paperHeightUnitsMV = useMotionValue(0);
  const printerTop = printerTopUnits();
  const slotY = slotYUnits();
  const hintTop = STAGE_TOP_MARGIN + 8;
  const hasContent = content !== null;

  useEffect(() => {
    paperHeightUnitsMV.set(paperHeightUnits);
  }, [paperHeightUnits, paperHeightUnitsMV]);

  const stageHeight = useTransform(() => {
    const printedUnits = hasContent ? paperHeightUnitsMV.get() * frac.get() : 0;
    return `calc(var(--u) * ${printerTop + PRINTER_H + Math.max(0, printedUnits)})`;
  });

  useEffect(() => {
    return () => {
      feeding.current?.stop();
      if (pressTimeoutRef.current) clearTimeout(pressTimeoutRef.current);
      if (printTimeoutRef.current) clearTimeout(printTimeoutRef.current);
      if (tearPressTimeoutRef.current) clearTimeout(tearPressTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    safe(() => setMuted(!soundEnabled));
  }, [soundEnabled]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? el.clientWidth;
      const next = unitFromWidth(w);
      setUnit(next);
    });
    ro.observe(el);
    const initial = unitFromWidth(el.clientWidth);
    setUnit(initial);
    return () => ro.disconnect();
  }, []);

  // Measure a hidden off-screen paper copy so the stage is sized before printing.
  useLayoutEffect(() => {
    if (!content) {
      setPaperHeightPx(0);
      return;
    }
    const el = measureRef.current;
    if (!el) {
      setPaperHeightPx(0);
      return;
    }
    const measure = () => setPaperHeightPx(el.offsetHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [unit, content]);

  const fireTear = () => {
    if (!tearFiredRef.current) {
      tearFiredRef.current = true;
      try {
        onTearRef.current();
      } catch (error) {
        console.error(error);
      }
    }
  };

  const fireTorn = () => {
    if (!tornFiredRef.current) {
      tornFiredRef.current = true;
      try {
        onTornRef.current?.();
      } catch (error) {
        console.error(error);
      }
    }
  };

  const tearByButton = () => {
    if (phase !== "printed" || flying) return;
    if (!prefersReducedMotion && soundEnabled) {
      safe(() => sfx.unlock());
      safe(() => sfx.button());
    }
    setTearPressed(true);
    if (tearPressTimeoutRef.current) clearTimeout(tearPressTimeoutRef.current);
    tearPressTimeoutRef.current = setTimeout(() => {
      setTearPressed(false);
      tearPressTimeoutRef.current = null;
      tear(0, 900);
    }, 140);
  };

  /** Print the receipt once. */
  const printOne = () => {
    if (!content) return;
    tearFiredRef.current = false;
    tornFiredRef.current = false;
    drag.current = null;
    pullX.set(0);
    pullY.set(0);
    setFlying(null);
    setHasPaper(true);

    if (prefersReducedMotion) {
      feeding.current?.stop();
      feeding.current = null;
      frac.set(1);
      setPhase("printed");
      return;
    }

    frac.set(0);
    setPhase("printing");

    const lines = 16 + content.items.length + content.rows.length;
    const dur = 0.9 + lines * 0.1;
    const stopSound = safe(() => sfx.feed(dur)) ?? (() => {});
    // a steady feed: it eases off the line for a beat, runs at an even speed, then stops
    const a = animate(frac, 1, { duration: dur, ease: [0.4, 0, 0.9, 1] });
    feeding.current = {
      stop: () => {
        safe(() => a.stop());
        safe(() => stopSound());
      },
    };
    a.then(() => {
      if (frac.get() < 0.999) return;
      feeding.current = null;
      setPhase("printed");
      safe(() => sfx.done());
    });
  };

  /** Rip the whole strip off at the slot; it flies away with the given velocity. */
  const tear = (vx: number, vy: number) => {
    if (!hasPaper || phase !== "printed" || flying) return;
    feeding.current?.stop();
    feeding.current = null;
    fireTear();

    if (prefersReducedMotion) {
      setHasPaper(false);
      setFlying(null);
      setPhase("idle");
      pullX.set(0);
      pullY.set(0);
      frac.set(0);
      fireTorn();
      return;
    }

    safe(() => sfx.rip());
    setPhase("tearing");
    setFlying({ x: pullX.get(), y: pullY.get(), vx, vy });
    setHasPaper(false);
    pullX.set(0);
    pullY.set(0);
  };

  // PRINT: starts the feed once from idle.
  const print = () => {
    if (!content || phase !== "idle" || flying) return;
    if (!prefersReducedMotion) {
      safe(() => sfx.unlock());
      safe(() => sfx.button());
    }
    setPressed(true);
    if (pressTimeoutRef.current) clearTimeout(pressTimeoutRef.current);
    if (printTimeoutRef.current) clearTimeout(printTimeoutRef.current);
    pressTimeoutRef.current = setTimeout(() => {
      setPressed(false);
      pressTimeoutRef.current = null;
    }, 140);
    printTimeoutRef.current = setTimeout(() => {
      printTimeoutRef.current = null;
      printOne();
    }, 160);
  };

  /* Pulling the strip: it gives a little (it's still attached), then rips. */
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (phase !== "printed" || flying) return;
    if (!prefersReducedMotion) safe(() => sfx.unlock());
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x0: e.clientX,
      y0: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      lt: e.timeStamp,
      vx: 0,
      vy: 0,
    };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || phase !== "printed" || flying) return;
    const dt = Math.max(1, e.timeStamp - d.lt);
    d.vx = ((e.clientX - d.lx) / dt) * 1000;
    d.vy = ((e.clientY - d.ly) / dt) * 1000;
    d.lx = e.clientX;
    d.ly = e.clientY;
    d.lt = e.timeStamp;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    // stretch with resistance; pushing it back into the printer does nothing
    pullX.set(dx * 0.3);
    pullY.set(Math.max(0, dy) * 0.3);
    if (Math.hypot(dx, Math.max(0, dy)) > 80) {
      drag.current = null;
      tear(d.vx || dx * 8, Math.max(d.vy, 300));
    }
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    animate(pullX, 0, { type: "spring", stiffness: 500, damping: 22 });
    animate(pullY, 0, { type: "spring", stiffness: 500, damping: 22 });
  };
  const onKey = (e: KeyboardEvent) => {
    if (phase !== "printed" || flying) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      tear(0, 900);
    }
  };

  const hint =
    phase === "printing"
      ? labels.hintPrinting
      : phase === "printed" || phase === "tearing"
        ? labels.hintTear
        : !hasContent
          ? loadingHint ?? labels.hintPress
          : labels.hintPress;
  const printDisabled = !hasContent || phase !== "idle" || !!flying;
  const printFontUnits = labels.printButton.length > 6 ? 8 : 11;
  const tearDisabled = phase !== "printed" || !!flying;
  const tearFontUnits = labels.tearButton.length > 6 ? 8 : 11;
  const hintVisible = phase !== "tearing";

  return (
    <MotionConfig reducedMotion="user">
      <div
        ref={rootRef}
        className={cn("relative w-full", className)}
        style={{ background: "transparent", visibility: unit === null ? "hidden" : "visible" }}
      >
        {/* sound on / off */}
        <button
          type="button"
          onClick={() => {
            const next = !soundEnabled;
            setSoundEnabled(next);
            safe(() => setMuted(!next));
            if (next && !prefersReducedMotion) {
              safe(() => sfx.unlock());
              safe(() => sfx.button());
            }
          }}
          aria-label={soundEnabled ? labels.soundOff : labels.soundOn}
          aria-pressed={soundEnabled}
          className="absolute right-4 bottom-4 z-40 grid size-10 cursor-pointer place-items-center rounded-full bg-white/70 text-[#2b2a27] shadow-[0_1px_2px_rgb(0_0_0/0.08),0_6px_16px_-8px_rgb(0_0_0/0.3)] ring-1 ring-black/5 backdrop-blur transition-[transform,background-color] duration-200 hover:bg-white active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4231a]"
        >
          {soundEnabled ? (
            <IconVolume size={18} stroke={2} aria-hidden="true" />
          ) : (
            <IconVolumeOff size={18} stroke={2} aria-hidden="true" />
          )}
        </button>

        {unit === null ? null : (
          <motion.div
            className="relative mx-auto"
            style={{ width: u(STAGE_W), height: stageHeight, marginBottom: 48, ["--u" as string]: `${unit}px` } as unknown as CSSProperties}
          >
            {content ? (
              /* Hidden off-screen measurement copy (same width/styles as the real paper). */
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  visibility: "hidden",
                  pointerEvents: "none",
                  left: u(PAPER_X),
                  width: u(PAPER_W),
                  top: 0,
                }}
              >
                <div ref={measureRef}>
                  <Paper content={content} labels={labels} />
                </div>
              </div>
            ) : null}

            {/* hint */}
            <motion.p
              key={hint}
              aria-live="polite"
              initial={{ opacity: 0, y: 4, filter: "blur(4px)" }}
              animate={{ opacity: hintVisible ? 1 : 0, y: 0, filter: "blur(0px)" }}
              className="absolute inset-x-0 text-center text-[#6f6a60]"
              style={{ top: u(hintTop), fontSize: fs(13) }}
            >
              {hint}
            </motion.p>

            {/* ---- the printer, from above ---- */}
            <div
              className="absolute z-20"
              style={{ left: u(20), top: u(printerTop), width: u(400), height: u(PRINTER_H) }}
            >
              {/* body */}
              <div
                className="absolute inset-0"
                style={{
                  borderRadius: u(40),
                  background:
                    "linear-gradient(180deg, #f6f4ef 0%, #ebe8e1 55%, #dedad1 100%)",
                  boxShadow: `inset 0 ${u(2)} ${u(1)} rgb(255 255 255 / 0.9), inset 0 ${u(-6)} ${u(10)} rgb(120 110 95 / 0.18), 0 ${u(2)} ${u(3)} rgb(60 50 40 / 0.18), ${u(10)} ${u(26)} ${u(40)} ${u(-8)} rgb(60 50 40 / 0.4)`,
                }}
              />
              {/* lid seam */}
              <div
                className="absolute"
                style={{
                  left: u(24),
                  right: u(24),
                  top: u(PRINTER_H - 92 - 2),
                  height: u(2),
                  borderRadius: u(2),
                  background: "rgb(120 110 95 / 0.25)",
                  boxShadow: `0 ${u(1)} 0 rgb(255 255 255 / 0.8)`,
                }}
              />
              {/* paper slot */}
              <div
                className="absolute"
                style={{
                  left: u(PAPER_X - 20 - 18),
                  width: u(PAPER_W + 36),
                  top: u(SLOT_OFFSET_FROM_PRINTER_TOP - 7),
                  height: u(14),
                  borderRadius: u(7),
                  background: "linear-gradient(180deg, #1b1a18, #3a3833)",
                  boxShadow: `inset 0 ${u(2)} ${u(3)} rgb(0 0 0 / 0.8), 0 ${u(1)} 0 rgb(255 255 255 / 0.85)`,
                }}
              />
              {/* paper lip waiting in the slot */}
              {!hasPaper && (
                <div
                  className="absolute bg-[#fbfaf6]"
                  style={{
                    left: u(PAPER_X - 20),
                    width: u(PAPER_W),
                    top: u(SLOT_OFFSET_FROM_PRINTER_TOP + 7),
                    height: u(9),
                    WebkitMask: ZIGZAG_BOTTOM,
                    mask: ZIGZAG_BOTTOM,
                  }}
                />
              )}
              {/* status light */}
              <div
                className="absolute flex items-center"
                style={{ left: u(160), top: u(50), gap: u(8) }}
              >
                <motion.span
                  className="block rounded-full"
                  style={{ width: u(9), height: u(9) }}
                  animate={
                    phase === "printing"
                      ? {
                          backgroundColor: ["#ffb340", "#7a5310", "#ffb340"],
                          boxShadow: [
                            `0 0 ${u(8)} #ffb340`,
                            "0 0 0px #ffb340",
                            `0 0 ${u(8)} #ffb340`,
                          ],
                        }
                      : {
                          backgroundColor: "#4fd27a",
                          boxShadow: `0 0 ${u(7)} rgb(79 210 122 / 0.8)`,
                        }
                  }
                  transition={
                    phase === "printing"
                      ? { duration: 0.5, repeat: Infinity }
                      : { duration: 0.3 }
                  }
                />
              </div>

              {/* TEAR button */}
              <button
                type="button"
                onClick={tearByButton}
                disabled={tearDisabled}
                aria-disabled={tearDisabled}
                aria-label={labels.tearButton}
                className={cn(
                  "absolute grid place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6b7280]",
                  tearDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                )}
                style={{
                  left: u(216),
                  top: u(PRINTER_H - 104 - 72),
                  width: u(72),
                  height: u(72),
                  background:
                    "radial-gradient(circle at 50% 45%, #2f2d29, #1a1917)",
                  boxShadow: `inset 0 ${u(2)} ${u(3)} rgb(0 0 0 / 0.6), 0 ${u(1)} 0 rgb(255 255 255 / 0.9)`,
                }}
              >
                <span
                  className="grid place-items-center rounded-full font-bold tracking-[0.04em] text-white transition-[transform,box-shadow,filter] duration-100"
                  style={{
                    width: u(60),
                    height: u(60),
                    fontSize: fs(tearFontUnits),
                    background:
                      "radial-gradient(circle at 38% 30%, #8a8f96 0%, #5c6168 38%, #3e4248 75%, #2a2d32 100%)",
                    boxShadow: tearPressed
                      ? `inset 0 ${u(3)} ${u(6)} rgb(0 0 0 / 0.55)`
                      : `inset 0 ${u(-3)} ${u(5)} rgb(0 0 0 / 0.45), inset 0 ${u(2)} ${u(2)} rgb(190 195 200 / 0.55), 0 ${u(4)} ${u(6)} rgb(0 0 0 / 0.45)`,
                    transform: tearPressed
                      ? `translateY(${u(2)}) scale(0.96)`
                      : "none",
                    filter: tearPressed ? "brightness(0.92)" : "none",
                    textShadow: `0 ${u(1)} ${u(1)} rgb(0 0 0 / 0.6)`,
                  }}
                >
                  {labels.tearButton}
                </span>
              </button>

              {/* PRINT button */}
              <button
                type="button"
                onClick={print}
                disabled={printDisabled}
                aria-disabled={printDisabled}
                aria-label={labels.printAria}
                className={cn(
                  "absolute grid place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d4231a]",
                  printDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                )}
                style={{
                  left: u(300),
                  top: u(PRINTER_H - 104 - 72),
                  width: u(72),
                  height: u(72),
                  background:
                    "radial-gradient(circle at 50% 45%, #2f2d29, #1a1917)",
                  boxShadow: `inset 0 ${u(2)} ${u(3)} rgb(0 0 0 / 0.6), 0 ${u(1)} 0 rgb(255 255 255 / 0.9)`,
                }}
              >
                <span
                  className="grid place-items-center rounded-full font-bold tracking-[0.04em] text-white transition-[transform,box-shadow,filter] duration-100"
                  style={{
                    width: u(60),
                    height: u(60),
                    fontSize: fs(printFontUnits),
                    background:
                      "radial-gradient(circle at 38% 30%, #ff8a7a 0%, #f2392c 38%, #c81d13 75%, #9c140d 100%)",
                    boxShadow: pressed
                      ? `inset 0 ${u(3)} ${u(6)} rgb(80 0 0 / 0.55)`
                      : `inset 0 ${u(-3)} ${u(5)} rgb(80 0 0 / 0.45), inset 0 ${u(2)} ${u(2)} rgb(255 200 190 / 0.7), 0 ${u(4)} ${u(6)} rgb(0 0 0 / 0.45)`,
                    transform: pressed
                      ? `translateY(${u(2)}) scale(0.96)`
                      : "none",
                    filter: pressed ? "brightness(0.92)" : "none",
                    textShadow: `0 ${u(1)} ${u(1)} rgb(100 0 0 / 0.6)`,
                  }}
                >
                  {labels.printButton}
                </span>
              </button>

              {/* maker's mark */}
              <span
                aria-hidden
                className="absolute bg-clip-text font-bold tracking-[-0.02em] text-transparent"
                style={{
                  left: u(34),
                  top: u(PRINTER_H - 182 - 18),
                  fontSize: fs(18),
                  backgroundImage:
                    "linear-gradient(180deg, #6b6b70 0%, #1c1c1f 42%, #000 50%, #0b0b0d 78%, #2a2a2e 100%)",
                  filter: `drop-shadow(0 ${u(1)} 0 rgb(255 255 255 / 0.9)) drop-shadow(0 ${u(1)} ${u(1.5)} rgb(0 0 0 / 0.25))`,
                }}
              >
                {BRAND.name.toLowerCase()}
              </span>
            </div>

            {/* serrated tear bar over the slot, above the paper */}
            <div
              className="absolute z-20"
              style={{
                left: u(PAPER_X - 22),
                width: u(PAPER_W + 44),
                top: u(slotY + 5),
                height: u(7),
                background:
                  "linear-gradient(180deg, #f4f5f7, #a9adb5 60%, #7c8089)",
                WebkitMask: ZIGZAG_BOTTOM_SMALL,
                mask: ZIGZAG_BOTTOM_SMALL,
                filter: `drop-shadow(0 ${u(1)} ${u(1)} rgb(0 0 0 / 0.35))`,
              }}
            />

            {/* the strip, dropping out of the slot; clipped at the slot so it comes from inside */}
            <div
              className="pointer-events-none absolute z-10 overflow-hidden"
              style={{
                left: u(PAPER_X - 40),
                width: u(PAPER_W + 80),
                top: u(slotY),
                height: u(3000),
              }}
            >
              {hasPaper && content ? (
                <motion.div
                  role="button"
                  tabIndex={0}
                  aria-label={labels.paperAria}
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  onKeyDown={onKey}
                  className="pointer-events-auto absolute top-0 cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#d4231a]/60 active:cursor-grabbing"
                  style={{
                    left: u(40),
                    width: u(PAPER_W),
                    x: pullX,
                    y: pullY,
                    rotate: pullR,
                    transformOrigin: "50% 0%",
                  }}
                >
                  <PaperSegment
                    frac={frac}
                    content={content}
                    labels={labels}
                  />
                </motion.div>
              ) : null}
            </div>

            {/* the strip that got torn off */}
            {flying && content ? (
              <motion.div
                className="pointer-events-none absolute z-30"
                style={{
                  left: u(PAPER_X),
                  width: u(PAPER_W),
                  top: u(slotY),
                  transformOrigin: "50% 0%",
                  WebkitMask: ZIGZAG_TOP,
                  mask: ZIGZAG_TOP,
                }}
                initial={{
                  x: flying.x,
                  y: flying.y,
                  rotate: flying.x * 0.04,
                  opacity: 1,
                }}
                animate={{
                  x: flying.x + flying.vx * 0.55,
                  y: flying.y + flying.vy * 0.55 + 120,
                  rotate:
                    flying.x * 0.04 +
                    flying.vx * 0.03 +
                    (flying.vx >= 0 ? 14 : -14),
                  opacity: 0,
                }}
                transition={{
                  duration: 0.85,
                  ease: [0.2, 0.7, 0.3, 1],
                  opacity: { duration: 0.85, ease: "easeIn" },
                }}
                onAnimationComplete={() => {
                  setFlying(null);
                  setPhase("idle");
                  frac.set(0);
                  fireTorn();
                }}
              >
                <Paper content={content} labels={labels} />
              </motion.div>
            ) : null}
          </motion.div>
        )}
      </div>
    </MotionConfig>
  );
}

/* ---------------------------------------------------------------------------
 * The paper
 * ------------------------------------------------------------------------- */

const ZIGZAG_TOP =
  "conic-gradient(from 135deg at top, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 12) 100%";
const ZIGZAG_BOTTOM =
  "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 12) 100%";
const ZIGZAG_BOTTOM_SMALL =
  "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 6) 100%";

function Row({
  l,
  r,
  strong,
  mono,
}: {
  l: string;
  r: string;
  strong?: boolean;
  mono?: boolean;
}) {
  return (
    <div
      className={cn("flex justify-between gap-3", strong && "font-bold")}
      style={{ fontSize: fs(strong ? 14 : 11.5) }}
    >
      <span className="min-w-0 break-words">{l}</span>
      <span className={cn("min-w-0 break-words text-right tabular-nums", mono && "font-mono")}>
        {r}
      </span>
    </div>
  );
}

function Rule() {
  return (
    <div
      className="border-t border-dashed border-[#2a2a2a]/50"
      style={{ margin: `${u(9)} 0` }}
    />
  );
}

function PaperSegment({
  frac,
  content,
  labels,
}: {
  frac: MotionValue<number>;
  content: ReceiptContent;
  labels: ReceiptPrinterLabels;
}) {
  const inner = useRef<HTMLDivElement | null>(null);
  const full = useMotionValue(0); // the whole receipt's height, measured
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => {
      full.set(el.offsetHeight);
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);
  // only the printed part exists yet; as it grows, the paper drops below the slot
  const height = useTransform(() => frac.get() * full.get());
  return (
    <motion.div className="relative overflow-hidden" style={{ height }}>
      <div ref={inner}>
        <Paper content={content} labels={labels} />
      </div>
    </motion.div>
  );
}

function Paper({
  content,
  labels,
}: {
  content: ReceiptContent;
  labels: ReceiptPrinterLabels;
}) {
  // content.scanCode is intentionally ignored in this step (rental receipts never print a code).
  const hasItems = content.items.length > 0;
  const hasRows = content.rows.length > 0;
  const hasTotal = !!content.total;
  const hasNote = !!content.note;
  const hasRef = !!content.reference;
  const hasSummary = hasTotal || hasNote;
  const hasBody = hasItems || hasRows || hasSummary;

  return (
    <div
      className="relative font-mono text-[#262624]"
      style={{
        padding: `${u(20)} ${u(18)} ${u(28)}`,
        lineHeight: 1.55,
        background:
          "linear-gradient(90deg, #f1f0eb 0%, #fdfdfa 6%, #fdfdfa 94%, #eeede8 100%)",
      }}
    >
      {/* thermal print is never quite black */}
      <div style={{ opacity: 0.88, filter: "blur(0.15px)" }}>
        <div className="text-center">
          <div
            className="font-bold tracking-[0.08em] uppercase"
            style={{ fontSize: fs(17) }}
          >
            {content.name}
          </div>
          {content.subtitle ? (
            <div style={{ fontSize: fs(10.5) }}>{content.subtitle}</div>
          ) : null}
          {content.status ? (
            <div style={{ marginTop: u(8) }}>
              <span
                className="inline-block border border-[#2a2a2a]/45 px-2 py-1 tracking-[0.08em] uppercase"
                style={{ fontSize: fs(10) }}
              >
                {content.status.label}
              </span>
            </div>
          ) : null}
        </div>

        {(hasBody || hasRef) && <Rule />}

        {hasItems ? (
          <>
            {content.items.map((it, idx) => (
              <Row key={`${it.name}-${idx}`} l={it.name} r={it.amount ?? ""} />
            ))}
            {(hasRows || hasSummary || hasRef) && <Rule />}
          </>
        ) : null}

        {hasRows
          ? content.rows.map((row, idx) => (
              <Row
                key={`${row.label}-${idx}`}
                l={row.label}
                r={row.value}
                strong={row.emphasis}
                mono={row.mono}
              />
            ))
          : null}

        {hasRows && (hasSummary || hasRef) && <Rule />}

        {hasTotal && content.total ? <Row l={content.total.label} r={content.total.value} strong /> : null}

        {hasNote ? (
          <div style={{ fontSize: fs(10.5), marginTop: u(8), color: "#4a4945" }}>
            {content.note}
          </div>
        ) : null}

        {hasSummary && hasRef && <Rule />}

        {hasRef ? (
          <div
            className="text-center tracking-[0.28em] break-words"
            style={{ fontSize: fs(10.5), marginTop: u(4) }}
          >
            {content.reference}
          </div>
        ) : null}

        {hasBody && !hasRef && <Rule />}

        <div
          className="text-center font-bold tracking-[0.2em]"
          style={{ fontSize: fs(12), marginTop: u(14) }}
        >
          {labels.thankYou}
        </div>
      </div>
      {/* the top end of the strip curls a touch */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0"
        style={{
          height: u(26),
          background:
            "linear-gradient(180deg, rgb(0 0 0 / 0.07), transparent)",
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * Sound: tiny WebAudio synth, created on the first touch
 * ------------------------------------------------------------------------- */

let audio: AudioContext | null = null;
let master: GainNode | null = null;
let muted = true; // default muted (no autoplay surprise)

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

const getAudioContext = (): AudioContext | null => {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  return safe(() => {
    if (!audio) audio = new Ctor();
    return audio;
  }) ?? null;
};

const globalOut = (): GainNode | null => {
  const c = getAudioContext();
  if (!c) return null;
  return safe(() => {
    if (!master) {
      master = c.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(c.destination);
    }
    return master;
  }) ?? null;
};

const setMuted = (m: boolean) => {
  muted = m;
  safe(() => {
    if (master) master.gain.value = m ? 0 : 1;
  });
};

function tone(
  freq: number,
  dur: number,
  o: { type?: OscillatorType; gain?: number; at?: number; to?: number } = {},
) {
  safe(() => {
    if (muted) return;
    const c = getAudioContext();
    const out = globalOut();
    if (!c || !out) return;
    const t = c.currentTime + (o.at ?? 0);
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain ?? 0.15, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  });
}

function noise(
  dur: number,
  o: {
    at?: number;
    gain?: number;
    freq?: number;
    type?: BiquadFilterType;
  } = {},
) {
  safe(() => {
    if (muted) return;
    const c = getAudioContext();
    const out = globalOut();
    if (!c || !out) return;
    const t = c.currentTime + (o.at ?? 0);
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = o.type ?? "lowpass";
    f.frequency.value = o.freq ?? 800;
    const g = c.createGain();
    g.gain.setValueAtTime(o.gain ?? 0.3, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t);
  });
}

const sfx = {
  unlock: () =>
    safe(() => {
      const c = getAudioContext();
      if (!c) return;
      void c.resume();
    }),
  button: () => {
    if (muted) return;
    noise(0.02, { freq: 1300, type: "bandpass", gain: 0.6 });
    tone(230, 0.05, { gain: 0.08, to: 160 });
  },
  /** The print head and stepper: a fast buzzing chatter over a low motor hum. */
  /**
   * The feed motor: a filtered sawtooth whine, chopped fast like a stepper advancing line by line,
   * with a little paper hiss on top. Fades in and out. Returns a stop for when the feed is cut short.
   */
  feed: (dur: number) => {
    if (muted) return () => {};
    const result = safe(() => {
      const c = getAudioContext();
      const outNode = globalOut();
      if (!c || !outNode) return () => {};
      const t = c.currentTime;
      const out = c.createGain();
      out.gain.setValueAtTime(0.0001, t);
      out.gain.exponentialRampToValueAtTime(0.06, t + 0.06);
      out.gain.setValueAtTime(0.06, t + Math.max(0.07, dur - 0.1));
      out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      out.connect(outNode);

      const chop = c.createGain(); // swings 0.16..1 at the line rate
      chop.gain.value = 0.58;
      const lfo = c.createOscillator();
      lfo.type = "square";
      lfo.frequency.value = 34;
      const depth = c.createGain();
      depth.gain.value = 0.42;
      lfo.connect(depth).connect(chop.gain);
      chop.connect(out);

      const motor = c.createOscillator();
      motor.type = "sawtooth";
      motor.frequency.setValueAtTime(290, t);
      motor.frequency.linearRampToValueAtTime(320, t + dur);
      const body = c.createBiquadFilter();
      body.type = "bandpass";
      body.frequency.value = 1300;
      body.Q.value = 1.4;
      motor.connect(body).connect(chop);

      const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      const hiss = c.createBufferSource();
      hiss.buffer = buf;
      const air = c.createBiquadFilter();
      air.type = "bandpass";
      air.frequency.value = 5200;
      air.Q.value = 0.8;
      const hissGain = c.createGain();
      hissGain.gain.value = 0.35;
      hiss.connect(air).connect(hissGain).connect(chop);

      for (const n of [lfo, motor, hiss]) {
        n.start(t);
        n.stop(t + dur + 0.05);
      }
      return () => {
        safe(() => {
          const now = c.currentTime;
          out.gain.cancelScheduledValues(now);
          out.gain.setValueAtTime(Math.max(out.gain.value, 0.0001), now);
          out.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
        });
      };
    });
    return result ?? (() => {});
  },
  done: () => {
    if (muted) return;
    tone(1568, 0.09, { gain: 0.03 });
    tone(2093, 0.14, { at: 0.08, gain: 0.025 });
  },
  /** Paper tearing across the serrated bar: a quick run of uneven crackles. */
  rip: () => {
    if (muted) return;
    for (let i = 0; i < 12; i++)
      noise(0.018 + Math.random() * 0.02, {
        at: i * 0.02 + Math.random() * 0.01,
        freq: 2200 + Math.random() * 3000,
        type: "highpass",
        gain: 0.25 + Math.random() * 0.3,
      });
  },
  cut: () => {
    if (muted) return;
    noise(0.04, { freq: 3000, type: "highpass", gain: 0.5 });
    tone(900, 0.04, { gain: 0.05 });
  },
};

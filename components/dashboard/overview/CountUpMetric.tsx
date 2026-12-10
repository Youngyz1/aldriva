"use client";

import { useEffect } from "react";
import { useLocale } from "next-intl";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { formatMoney } from "@/lib/money";

type MetricFormat = "count" | "money" | "percent" | "duration";

interface CountUpMetricProps {
  value: number;
  format: MetricFormat;
  currency?: string;
  className?: string;
}

function formatMetric(value: number, format: MetricFormat, currency: string, locale: string) {
  const safeValue = Number.isFinite(value) ? value : 0;
  switch (format) {
    case "money":
      return formatMoney(safeValue, currency, locale);
    case "percent":
      return `${Math.round(safeValue)}%`;
    case "duration":
      return `${Math.round(safeValue)}m`;
    case "count":
    default:
      return Math.round(safeValue).toLocaleString(locale);
  }
}

export function CountUpMetric({
  value,
  format,
  currency = "USD",
  className,
}: CountUpMetricProps) {
  const locale = useLocale();
  const reduceMotion = useReducedMotion();
  const target = Number.isFinite(value) ? value : 0;
  const motionValue = useMotionValue(reduceMotion ? target : 0);
  const displayValue = useTransform(motionValue, (current) =>
    formatMetric(current, format, currency, locale)
  );
  const finalValue = formatMetric(target, format, currency, locale);

  useEffect(() => {
    if (reduceMotion) {
      motionValue.set(target);
      return;
    }

    const controls = animate(motionValue, target, {
      duration: 0.85,
      ease: "easeOut",
    });
    return () => controls.stop();
  }, [motionValue, reduceMotion, target]);

  return (
    <>
      <motion.span className={className} aria-hidden="true">
        {displayValue}
      </motion.span>
      <span className="sr-only">{finalValue}</span>
    </>
  );
}

"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { getFundraiserProgressRingState } from "@/lib/fundraiser-progress-ring";

export default function FundraiserProgressRing({
  percentage,
  size,
}: {
  percentage: number;
  size: number;
}) {
  const id = useId().replace(/:/g, "");
  const t = useTranslations("Fundraisers.publicDonationPanel");
  const { value, fromColor, toColor } = getFundraiserProgressRingState(percentage);
  const strokeWidth = Math.max(4, Math.round(size * 0.12));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - value / 100);
  const gradientId = `fundraiser-ring-${id}`;

  return (
    <div
      role="progressbar"
      aria-label={t("progressLabel")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value}%`}
      className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-white"
      style={{ width: size, height: size }}
    >
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="absolute inset-0 -rotate-90"
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={fromColor} />
            <stop offset="100%" stopColor={toColor} />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#E4E4E7"
          strokeWidth={strokeWidth}
        />
        {value > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        )}
      </svg>
      <span
        aria-hidden="true"
        className="relative font-semibold leading-none text-zinc-900"
        style={{ fontSize: Math.max(10, Math.round(size * 0.24)) }}
      >
        {Math.round(value)}%
      </span>
    </div>
  );
}

export const FUNDRAISER_PROGRESS_COLORS = {
  activeStart: "#84CC16",
  activeEnd: "#059669",
  completeStart: "#F97316",
  completeEnd: "#EAB308",
} as const;

export function getFundraiserProgressRingState(percentage: number) {
  const safePercentage = Number.isFinite(percentage) ? percentage : 0;
  const value = Math.min(100, Math.max(0, safePercentage));
  const complete = value >= 100;

  return {
    value,
    complete,
    fromColor: complete
      ? FUNDRAISER_PROGRESS_COLORS.completeStart
      : FUNDRAISER_PROGRESS_COLORS.activeStart,
    toColor: complete
      ? FUNDRAISER_PROGRESS_COLORS.completeEnd
      : FUNDRAISER_PROGRESS_COLORS.activeEnd,
  };
}

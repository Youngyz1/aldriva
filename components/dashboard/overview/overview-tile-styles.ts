export type OverviewTileTone = "orange" | "dark" | "neutral";

export function overviewTileMutedClass(tone: OverviewTileTone = "neutral"): string {
  return tone === "neutral" ? "text-muted-foreground" : "text-current/75";
}

export const OVERVIEW_TILE_COUNT_CLASS =
  "text-2xl sm:text-3xl font-semibold leading-none tracking-tight tabular-nums";

export const OVERVIEW_TILE_MONEY_CLASS =
  "whitespace-nowrap text-xl sm:text-2xl font-semibold leading-tight tracking-tight tabular-nums";

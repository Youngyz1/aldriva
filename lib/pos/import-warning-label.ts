export type TranslateLike = ((key: string) => string) & { has?: (key: string) => boolean };

export function formatPosImportWarningCode(
  te: TranslateLike,
  code: string,
  fallback: string,
): string {
  if (typeof te.has === "function") {
    return te.has(code) ? te(code) : fallback;
  }
  try {
    const msg = te(code);
    if (
      typeof msg === "string" &&
      msg &&
      msg !== code &&
      msg !== `PosImportErrors.${code}`
    ) {
      return msg;
    }
  } catch {
    // fall through
  }
  return fallback;
}

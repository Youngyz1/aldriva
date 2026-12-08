export const STAGE_W = 440;
export const MAX_UNIT_PX = 1.15;
export const STAGE_TOP_MARGIN = 24;
export const HINT_AREA_H = 88; // fixed space above printer for hint + tear button
export const PRINTER_H = 240;
export const SLOT_OFFSET_FROM_PRINTER_TOP = 190; // slot on the printer's bottom edge area

export function unitFromWidth(widthPx: number): number | null {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return null;
  return Math.min(widthPx / STAGE_W, MAX_UNIT_PX);
}

export function printerTopUnits(): number {
  return STAGE_TOP_MARGIN + HINT_AREA_H;
}

export function slotYUnits(): number {
  return printerTopUnits() + SLOT_OFFSET_FROM_PRINTER_TOP;
}

export function stageHeightUnits(paperHeightUnits: number): number {
  const h = Number.isFinite(paperHeightUnits) ? Math.max(0, paperHeightUnits) : 0;
  return printerTopUnits() + PRINTER_H + h;
}

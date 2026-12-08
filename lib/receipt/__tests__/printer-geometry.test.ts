/**
 * lib/receipt/__tests__/printer-geometry.test.ts
 *
 * Pure geometry for the animated receipt printer. No React, no DOM.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  HINT_AREA_H,
  MAX_UNIT_PX,
  PRINTER_H,
  SLOT_OFFSET_FROM_PRINTER_TOP,
  STAGE_TOP_MARGIN,
  STAGE_W,
  printerTopUnits,
  slotYUnits,
  stageHeightUnits,
  unitFromWidth,
} from "../printer-geometry.ts";

describe("printer-geometry", () => {
  test("constants match the flipped layout", () => {
    assert.equal(STAGE_W, 440);
    assert.equal(MAX_UNIT_PX, 1.15);
    assert.equal(STAGE_TOP_MARGIN, 24);
    assert.equal(HINT_AREA_H, 88);
    assert.equal(PRINTER_H, 240);
    assert.equal(SLOT_OFFSET_FROM_PRINTER_TOP, 190);
  });

  test("unitFromWidth scales width and caps at MAX_UNIT_PX", () => {
    assert.ok(Math.abs((unitFromWidth(320) as number) - 320 / 440) < 1e-9);
    assert.equal(unitFromWidth(440), 1);
    assert.equal(unitFromWidth(600), 1.15);
  });

  test("unitFromWidth returns null for non-positive or non-finite widths", () => {
    assert.equal(unitFromWidth(0), null);
    assert.equal(unitFromWidth(-5), null);
    assert.equal(unitFromWidth(NaN), null);
    assert.equal(unitFromWidth(Infinity), null);
  });

  test("printerTopUnits places printer below top margin and hint area", () => {
    assert.equal(printerTopUnits(), 112);
  });

  test("slotYUnits places slot near the printer bottom edge", () => {
    assert.equal(slotYUnits(), 302);
  });

  test("stageHeightUnits is printer block plus paper height", () => {
    assert.equal(stageHeightUnits(300), 652);
  });

  test("stageHeightUnits treats negative and NaN paper height as 0", () => {
    assert.equal(stageHeightUnits(-10), 352);
    assert.equal(stageHeightUnits(NaN), 352);
  });
});

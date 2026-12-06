const { test } = require("node:test");
const assert = require("node:assert/strict");

const placementModule = import("../../components/homepage/hero-open-card-placement.mjs");

const realCardBands = [
  { name: "3–5 real cards", counts: [3, 5], share: 0.5 },
  { name: "6–14 real cards", counts: [6, 14], share: 0.25 },
  { name: "15–29 real cards", counts: [15, 29], share: 0.125 },
  { name: "30 real cards", counts: [30], share: 0 },
];

function hasAdjacentOpenSlots(indices, columns) {
  const positions = [...indices];
  return positions.some((left, index) => positions.slice(index + 1).some((right) => {
    const leftRow = Math.floor(left / columns);
    const rightRow = Math.floor(right / columns);
    const rowDistance = Math.abs(leftRow - rightRow);
    const columnDistance = Math.min(Math.abs((left % columns) - (right % columns)), columns - Math.abs((left % columns) - (right % columns)));
    return (rowDistance === 0 && columnDistance === 1) || (columnDistance === 0 && rowDistance === 1);
  }));
}

function maxFrontAdjacentRun(indices, columns, rows) {
  const visible = new Set([...indices].filter((index) =>
    Math.cos(((index % columns) * Math.PI * 2) / columns) > 0.04
  ));
  const visited = new Set();
  let maxRun = 0;
  for (const index of visible) {
    if (visited.has(index)) continue;
    const queue = [index];
    visited.add(index);
    let run = 0;
    while (queue.length) {
      const current = queue.pop();
      const row = Math.floor(current / columns);
      const column = current % columns;
      run += 1;
      const neighbors = [
        row * columns + ((column + columns - 1) % columns),
        row * columns + ((column + 1) % columns),
        ...(row > 0 ? [current - columns] : []),
        ...(row < rows - 1 ? [current + columns] : []),
      ];
      for (const neighbor of neighbors) {
        if (visible.has(neighbor) && !visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    maxRun = Math.max(maxRun, run);
  }
  return maxRun;
}

function largestCircularGap(indices, total) {
  const sorted = [...indices].sort((left, right) => left - right);
  if (sorted.length < 2) return total;
  return Math.max(...sorted.map((value, index) => (sorted[(index + 1) % sorted.length] ?? sorted[0] + total) - value));
}

test("open-card share follows each real-card count band", async (t) => {
  const { getOpenAdSlotIndices, getOpenCardShare } = await placementModule;
  for (const band of realCardBands) {
    await t.test(band.name, () => {
      for (const realCardCount of band.counts) {
        assert.equal(getOpenCardShare(realCardCount), band.share);
        for (const rows of [2, 3]) {
          const columns = 24;
          const slots = getOpenAdSlotIndices(realCardCount, columns, rows);
          assert.equal(slots.size, Math.round(columns * rows * band.share), `N=${realCardCount}, rows=${rows}`);

          if (realCardCount >= 6 && realCardCount < 30) {
            assert.equal(hasAdjacentOpenSlots(slots, columns), false, `N=${realCardCount}, rows=${rows}`);
            for (let row = 0; row < rows; row += 1) {
              const frontCount = [...slots].filter((index) => Math.floor(index / columns) === row && Math.cos(((index % columns) * Math.PI * 2) / columns) > 0.04).length;
              assert.ok(frontCount <= 1, `N=${realCardCount}, row=${row}`);
            }
          } else if (realCardCount >= 3 && realCardCount <= 5) {
            assert.ok(maxFrontAdjacentRun(slots, columns, rows) <= 2, `N=${realCardCount}, rows=${rows}`);
          }
        }
      }
    });
  }
});

test("fewer than three real cards do not create open slots", async () => {
  const { getOpenAdSlotIndices, getOpenCardShare } = await placementModule;
  assert.equal(getOpenCardShare(2), 0);
  assert.equal(getOpenAdSlotIndices(2, 24, 2).size, 0);
});

test("the 3–5 card band stays evenly staggered at odd and narrow drum widths", async () => {
  const { getOpenAdSlotIndices } = await placementModule;
  for (const columns of [8, 9, 11, 17]) {
    for (const rows of [2, 3]) {
      const slots = getOpenAdSlotIndices(4, columns, rows);
      assert.equal(slots.size, Math.round(columns * rows * 0.5));
      assert.ok(maxFrontAdjacentRun(slots, columns, rows) <= 2, `columns=${columns}, rows=${rows}`);
    }
  }
});

test("all ratio bands stay evenly distributed at responsive column counts", async () => {
  const { getOpenAdSlotIndices } = await placementModule;
  for (const { realCardCount, share } of [
    { realCardCount: 4, share: 0.5 },
    { realCardCount: 10, share: 0.25 },
    { realCardCount: 20, share: 0.125 },
  ]) {
    for (const columns of [8, 9, 12, 17, 24]) {
      for (const rows of [2, 3]) {
        const total = columns * rows;
        const slots = getOpenAdSlotIndices(realCardCount, columns, rows);
        assert.equal(slots.size, Math.round(total * share), `N=${realCardCount}, columns=${columns}, rows=${rows}`);
        assert.ok(largestCircularGap(slots, total) <= Math.ceil((total / slots.size) * 2), `N=${realCardCount}, columns=${columns}, rows=${rows}`);
        const rowCounts = Array.from({ length: rows }, (_, row) => [...slots].filter((index) => Math.floor(index / columns) === row).length);
        assert.ok(Math.max(...rowCounts) - Math.min(...rowCounts) <= 2, `N=${realCardCount}, columns=${columns}, rows=${rows}`);
      }
    }
  }
});

test("repeated real cards stay separated between neighboring drum slots", async () => {
  const { getDrumCardIndices, getOpenAdSlotIndices } = await placementModule;
  for (const realCardCount of [3, 4, 5, 6, 14, 15, 23, 29, 30]) {
    for (const columns of [9, 17, 24]) {
      for (const rows of [2, 3]) {
      const openSlots = getOpenAdSlotIndices(realCardCount, columns, rows);
      const cardIndices = getDrumCardIndices(realCardCount, columns, rows, openSlots);
      const cells = cardIndices.map((card, index) => ({ index, card })).filter(({ card }) => card !== null);
      for (let leftIndex = 0; leftIndex < cells.length; leftIndex += 1) {
        for (let rightIndex = leftIndex + 1; rightIndex < cells.length; rightIndex += 1) {
          const left = cells[leftIndex];
          const right = cells[rightIndex];
          if (left.card !== right.card) continue;
          const rowDistance = Math.abs(Math.floor(left.index / columns) - Math.floor(right.index / columns));
          const directColumnDistance = Math.abs((left.index % columns) - (right.index % columns));
          const columnDistance = Math.min(directColumnDistance, columns - directColumnDistance);
          assert.ok(rowDistance > 1 || columnDistance > 1, `N=${realCardCount}, slots=${left.index}/${right.index}`);
        }
      }
      }
    }
  }
});

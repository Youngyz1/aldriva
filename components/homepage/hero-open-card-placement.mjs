/** @param {number} realCardCount */
export function getOpenCardShare(realCardCount) {
  if (realCardCount < 3 || realCardCount >= 30) return 0;
  if (realCardCount <= 5) return 0.5;
  if (realCardCount <= 14) return 0.25;
  return 0.125;
}

/** @param {number} left @param {number} right @param {number} columns */
export function areDrumSlotsAdjacent(left, right, columns) {
  const leftRow = Math.floor(left / columns);
  const rightRow = Math.floor(right / columns);
  const rowDistance = Math.abs(leftRow - rightRow);
  const directColumnDistance = Math.abs((left % columns) - (right % columns));
  const columnDistance = Math.min(directColumnDistance, columns - directColumnDistance);
  return (rowDistance === 0 && columnDistance === 1) || (columnDistance === 0 && rowDistance === 1);
}

/** @param {number} index @param {number} columns */
function isInitialFrontGroupSlot(index, columns) {
  return Math.cos(((index % columns) * Math.PI * 2) / columns) > 0.04;
}

/** @param {number} realCardCount @param {number} columns @param {number} rows @returns {Set<number>} */
export function getOpenAdSlotIndices(realCardCount, columns, rows) {
  const share = getOpenCardShare(realCardCount);
  if (share === 0 || columns < 1 || rows < 1) return new Set();

  const total = columns * rows;
  const targetCount = Math.round(total * share);

  if (share === 0.5) {
    const selected = new Set();
    for (let index = 0; index < total; index += 1) {
      const row = Math.floor(index / columns);
      const column = index % columns;
      if ((row + column) % 2 === 0) selected.add(index);
    }
    return selected;
  }

  const allIndices = Array.from({ length: total }, (_, index) => index);
  const targetIndices = Array.from(
    { length: targetCount },
    (_, index) => Math.floor(((index + 0.5) * total) / targetCount)
  );
  const selected = [];
  const frontCountByRow = Array(rows).fill(0);

  const canSelect = (candidate) => {
    const row = Math.floor(candidate / columns);
    return !selected.includes(candidate) &&
      !selected.some((index) => areDrumSlotsAdjacent(index, candidate, columns)) &&
      (!isInitialFrontGroupSlot(candidate, columns) || frontCountByRow[row] === 0);
  };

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
      const row = Math.floor(candidate / columns);
      if (isInitialFrontGroupSlot(candidate, columns)) frontCountByRow[row] += 1;
    }
  }

  if (selected.length < targetCount) {
    const fallback = [...allIndices].sort((left, right) => {
      const leftDistance = Math.min(...targetIndices.map((target) => Math.abs(left - target)));
      const rightDistance = Math.min(...targetIndices.map((target) => Math.abs(right - target)));
      return leftDistance - rightDistance ||
        Number(isInitialFrontGroupSlot(left, columns)) - Number(isInitialFrontGroupSlot(right, columns)) ||
        left - right;
    });
    for (const candidate of fallback) {
      if (!canSelect(candidate)) continue;
      selected.push(candidate);
      const row = Math.floor(candidate / columns);
      if (isInitialFrontGroupSlot(candidate, columns)) frontCountByRow[row] += 1;
      if (selected.length === targetCount) break;
    }
  }

  return new Set(selected);
}

/** @param {number} cardCount @param {number} column @param {number} row @param {number} columns */
export function getDrumCardIndex(cardCount, column, row, columns) {
  if (cardCount < 1) return 0;
  const rowStride = cardCount === 3 ? 0 : Math.floor(cardCount / 2);
  const repeatsAtSeam = cardCount > 1 && columns % cardCount === 1 && column === columns - 1;
  const cardIndex = repeatsAtSeam ? (cardCount >= 7 ? 5 : 1) : column;
  return (cardIndex + row * rowStride) % cardCount;
}

/** @param {number} cardCount @param {number} columns @param {number} rows @param {Set<number>} openSlots @returns {(number | null)[]} */
export function getDrumCardIndices(cardCount, columns, rows, openSlots) {
  const cardIndices = Array(columns * rows).fill(null);
  if (cardCount < 1) return cardIndices;

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column;
      if (openSlots.has(index)) continue;

      const preferred = getDrumCardIndex(cardCount, column, row, columns);
      const neighbors = [];
      if (column > 0) neighbors.push(index - 1);
      else if (columns > 1) neighbors.push(index + columns - 1);
      if (column === columns - 1 && columns > 1) neighbors.push(row * columns);
      if (row > 0) {
        const previousRowStart = (row - 1) * columns;
        neighbors.push(previousRowStart + ((column + columns - 1) % columns));
        neighbors.push(previousRowStart + column);
        neighbors.push(previousRowStart + ((column + 1) % columns));
      }

      const blocked = new Set(neighbors.map((neighbor) => cardIndices[neighbor]).filter((cardIndex) => cardIndex !== null));
      const cardIndex = Array.from({ length: cardCount }, (_, candidate) => candidate)
        .sort((left, right) => {
          const leftDistance = Math.min((left - preferred + cardCount) % cardCount, (preferred - left + cardCount) % cardCount);
          const rightDistance = Math.min((right - preferred + cardCount) % cardCount, (preferred - right + cardCount) % cardCount);
          return leftDistance - rightDistance || left - right;
        })
        .find((candidate) => !blocked.has(candidate));

      cardIndices[index] = cardIndex ?? preferred;
    }
  }

  return cardIndices;
}

/** @param {number} photoCount @param {number} [selectedIndex] */
export function getPhotoGalleryState(photoCount, selectedIndex = 0) {
  const total = Number.isFinite(photoCount) ? Math.max(0, Math.floor(photoCount)) : 0;
  const requestedIndex = Number.isFinite(selectedIndex) ? Math.floor(selectedIndex) : 0;
  const currentIndex = total === 0 ? 0 : Math.min(Math.max(0, requestedIndex), total - 1);
  const hasNavigation = total > 1;

  return {
    hasPhotos: total > 0,
    hasNavigation,
    currentIndex,
    counter: hasNavigation ? `${currentIndex + 1} / ${total}` : null,
  };
}

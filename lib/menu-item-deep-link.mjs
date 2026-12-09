export function resolveMenuItemDeepLink(itemId, items) {
  if (typeof itemId !== "string" || !itemId.trim() || !Array.isArray(items)) return null;
  return items.find((item) => item && item.id === itemId) ?? null;
}

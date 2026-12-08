export interface MenuItemDeepLinkCandidate {
  id: string;
}

export function resolveMenuItemDeepLink<T extends MenuItemDeepLinkCandidate>(
  itemId: unknown,
  items: readonly T[],
): T | null;

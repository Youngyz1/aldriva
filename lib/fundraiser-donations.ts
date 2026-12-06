export const FUNDRAISER_CURRENCY = "USD";
export const DONATIONS_PAGE_SIZE = 20;
export const DONATIONS_MAX_PAGE_SIZE = 30;

export type DonationSort = "newest" | "largest";
export type DonationModalTab = "all" | "top";

export function isAnonymousDonorName(name: string | null | undefined): boolean {
  return name?.trim().toLowerCase() === "anonymous";
}

export function getDonationModalState(search: string): {
  open: boolean;
  tab: DonationModalTab;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return {
    open: params.get("modal") === "donations",
    tab: params.get("tab") === "top" ? "top" : "all",
  };
}

export function getDonationModalHref(
  pathname: string,
  search: string,
  open: boolean,
  tab: DonationModalTab = "all",
  hash = ""
): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (open) {
    params.set("modal", "donations");
    params.set("tab", tab);
  } else {
    params.delete("modal");
    params.delete("tab");
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

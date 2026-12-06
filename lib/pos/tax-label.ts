export function isDefaultTaxLabel(label: string | null | undefined): boolean {
  const normalized = (label ?? "").trim().toLowerCase();
  return normalized === "" || normalized === "tax" || normalized === "taxe";
}

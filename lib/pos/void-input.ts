export function normalizeVoidReason(value: string): string | null {
  const reason = value.trim();
  if (reason.length < 3 || reason.length > 500) return null;
  return reason;
}

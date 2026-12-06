export function receivedMinor(amountPaidMinor: string, changeDueMinor: string): string | null {
  const minorRe = /^\d{1,18}$/;
  if (!minorRe.test(amountPaidMinor) || !minorRe.test(changeDueMinor)) return null;
  return (BigInt(amountPaidMinor) + BigInt(changeDueMinor)).toString();
}

/** Shared money formatting: always with the ISO currency code; a missing amount shows "—", never a made-up 0. */
export function formatMoney(value: unknown, currency?: string, maxDecimals = 0): string {
  if (value === null || value === undefined) return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  const text = maxDecimals > 0 ? amount.toLocaleString(undefined, { maximumFractionDigits: maxDecimals }) : Math.round(amount).toLocaleString();
  return currency ? `${currency} ${text}` : text;
}

/** Shared money formatting for the website: the ISO currency (symbol via Intl); a missing amount shows "—", never a made-up 0. */
export function formatMoney(value: unknown, currency?: string, decimals = 2): string {
  if (value === null || value === undefined) return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  if (!currency) return amount.toLocaleString(undefined, { maximumFractionDigits: decimals });
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: Math.min(decimals, 2), maximumFractionDigits: decimals }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(decimals)}`;
  }
}

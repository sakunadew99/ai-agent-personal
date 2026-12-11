/**
 * Bank alerts -> expenses. The native listener (only after you allow Notification access, only for the apps you pick)
 * keeps alerts that mention an amount on this phone. Here they are read as plain text, never as instructions: we pull out
 * the amount, currency, debit/credit and the shop name with simple patterns, and nothing is saved until you tap ✓.
 * The alert text itself is never sent to the server or to AI; only the expense you confirm is.
 */
import { Shield, type AppInfo } from "./shield";

type Native = {
  bankAlertsEnabled?(): boolean; openNotificationAccess?(): void; getBankApps?(): string; setBankApps?(json: string): string;
  getBankAlerts?(): string; dismissBankAlerts?(idsJson: string): number;
};
const N = Shield as unknown as Native | null;

export type BankAlert = { id: string; pkg: string; app: string; title: string; text: string; at: number };
export type Parsed = { amount: number; currency: string; kind: "debit" | "credit" | "unknown"; merchant: string | null; category: string };

export const canReadAlerts = () => !!N?.getBankAlerts;
export const alertsAllowed = () => { try { return !!N?.bankAlertsEnabled?.(); } catch { return false; } };
export const openAccess = () => { try { N?.openNotificationAccess?.(); } catch { /* settings screen missing */ } };
export function bankApps(): string[] { try { return JSON.parse(N?.getBankApps?.() || "[]"); } catch { return []; } }
export function setBankApps(pkgs: string[]): string[] { try { return JSON.parse(N?.setBankApps?.(JSON.stringify(pkgs.slice(0, 20))) || "[]"); } catch { return []; } }
export function bankAlerts(): BankAlert[] { try { return JSON.parse(N?.getBankAlerts?.() || "[]"); } catch { return []; } }
export function dismissAlerts(ids: string[]): number { try { return N?.dismissBankAlerts?.(JSON.stringify(ids)) ?? 0; } catch { return 0; } }

/** Apps that are probably a bank, a wallet or the SMS app (suggested first in the picker; you choose). */
export const LIKELY_BANK = /bank|sampath|combank|commercial|hnb|hatton|\bboc\b|ceylon|people'?s|ndb|dfcc|seylan|nations|ntb|amana|pan asia|union|frimi|genie|ez ?cash|mcash|upay|lankapay|payhere|wallet|messages|messaging|sms/i;
export const suggestApps = (apps: AppInfo[]) => apps.filter(a => LIKELY_BANK.test(`${a.label} ${a.packageName}`));

const CUR: Record<string, string> = { rs: "LKR", "rs.": "LKR", lkr: "LKR", usd: "USD", "us$": "USD", $: "USD", inr: "INR", eur: "EUR", gbp: "GBP", aud: "AUD" };
const AMOUNT = /(?:\b(LKR|Rs\.?|USD|US\$|INR|EUR|GBP|AUD)\s?|(\$)\s?)([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?|\b([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?\s?(LKR|Rs)\b/gi;
const NOT_THE_PAYMENT = /(bal(?:ance)?|avl|available|limit|outstanding|due|o\/s|min(?:imum)?)\W{0,6}(?:is\W{0,3})?$/i;
const DEBIT = /\b(debited|debit(?!\s*card)|purchases?|purchased|spent|paid|payment\s+(?:of|made|to)|withdrawn|withdrawal|atm|pos|charged|deducted|transferred\s+to|sent\s+to|dr)\b/i;
const CREDIT = /\b(credited|deposit(?:ed)?|received|salary|refund(?:ed)?|reversal|reversed|cr)\b/i;
const MERCHANT = /\b(?:at|@|to|from|merchant:?)\s+([A-Za-z0-9][A-Za-z0-9&'.\-* ]{1,40}?)(?=\s+(?:on|for|via|ref|reference|avl|available|bal|balance|using|with|dated|at|is|was)\b|\s*[.,;:()]|\s+\d|$)/i;
const NOT_A_SHOP = /^(your|a\/c|ac|acc|account|card|the|you|ur|xx|\*+)\b/i;

const CATS: [string, RegExp][] = [
  ["food", /keells|cargills|food ?city|arpico|glomark|spar|laugfs super|pizza|kfc|mcdonald|burger|restaurant|cafe|caf[eé]|bakery|uber ?eats|foodpanda|pickme food|kottu|hotel|bites|kitchen|juice|tea|coffee/i],
  ["transport", /pickme|uber|fuel|ceypetco|lanka ioc|\bioc\b|petrol|filling|shed|kangaroo|taxi|\bbus\b|railway|sltb|expressway|parking|highway/i],
  ["subscriptions", /netflix|spotify|youtube|google|apple|icloud|openai|chatgpt|dialog|mobitel|\bslt\b|hutch|airtel|broadband|internet|reload|microsoft|adobe|canva/i],
  ["health", /pharmacy|osu ?sala|hospital|asiri|nawaloka|durdans|hemas|lanka hospitals|channel|clinic|medical|healthguard|dental|lab/i],
  ["shopping", /daraz|odel|nolimit|cool planet|fashion bug|abans|singer|softlogic|damro|amazon|aliexpress|temu|kapruka|mall/i],
  ["education", /udemy|coursera|edx|sarasavi|vijitha|book|university|institute|campus|school|course|exam|ielts|goethe/i],
  ["housing", /rent|boarding|water board|nwsdb|\bceb\b|electricity|leco|lanka electricity/i],
];

/** Plain pattern matching. Returns null when no payment amount is found. */
export function parseAlert(text: string): Parsed | null {
  const t = text.replace(/\s+/g, " ").trim();
  let amount = 0, currency = "LKR";
  for (const m of t.matchAll(AMOUNT)) {
    const before = t.slice(Math.max(0, (m.index ?? 0) - 25), m.index ?? 0);
    if (NOT_THE_PAYMENT.test(before)) continue;                        // "Avl Bal LKR 45,000" is not the payment
    const whole = (m[3] || m[5] || "").replace(/,/g, ""), dec = m[4] || m[6] || "";
    const n = Number(`${whole}${dec}`);
    if (!Number.isFinite(n) || n <= 0 || n > 50_000_000) continue;
    amount = Math.round(n * 100) / 100;
    currency = CUR[String(m[1] || m[2] || m[7] || "rs").toLowerCase()] || "LKR";
    break;
  }
  if (!amount) return null;
  const d = DEBIT.exec(t), c = CREDIT.exec(t);
  const kind = d && c ? (d.index <= c.index ? "debit" : "credit") : d ? "debit" : c ? "credit" : "unknown";
  const mm = MERCHANT.exec(t);
  let merchant = mm ? mm[1].trim().replace(/[*\-.]+$/, "") : null;
  if (merchant && (NOT_A_SHOP.test(merchant) || /^[0-9xX*\s-]+$/.test(merchant))) merchant = null;
  const hay = `${merchant || ""} ${t}`;
  const category = CATS.find(([, re]) => re.test(merchant || ""))?.[0] || CATS.find(([, re]) => re.test(hay))?.[0] || "other";
  return { amount, currency, kind, merchant: merchant ? merchant.slice(0, 60) : null, category };
}

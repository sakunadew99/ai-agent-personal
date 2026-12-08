/**
 * Phone-only extras from our own native module (no extra packages): the "Sakuna today" home-screen widget, app-icon quick
 * actions and spoken cues. Each is optional: on an older APK (or iOS/web) these quietly do nothing.
 */
import type { ApiRecord as Row } from "./api";
import { Shield } from "./shield";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type Extras = { setWidgetData?(json: string): number; speak?(text: string, lang: string): boolean; stopSpeaking?(): void; setShortcuts?(json: string): number };
const X = Shield as unknown as Extras | null;

export const canSpeak = () => !!X?.speak;
export function speak(text: string, lang = "en"): void { try { X?.speak?.(text, lang); } catch { /* no voice on this phone */ } }
export function stopSpeaking(): void { try { X?.stopSpeaking?.(); } catch { /* ignore */ } }

/** Long-press the app icon: these open Sakuna with sakuna://quick/<id> (handled by quickAction in App). */
export function setQuickActions(): void {
  try {
    X?.setShortcuts?.(JSON.stringify([{ id: "water", label: "💧 +250 ml water" }, { id: "spend", label: "💸 Log a spend" },
      { id: "ask", label: "🎙 Ask Sakuna" }, { id: "hq", label: "🏢 Sakuna HQ" }]));
  } catch { /* older APK */ }
}

let lastWidget = 0;
/** Refreshes the home-screen widget from today's numbers (at most every 5 minutes unless forced). */
export async function updateWidget(api: Api, force = false): Promise<void> {
  if (!X?.setWidgetData || (!force && Date.now() - lastWidget < 5 * 60_000)) return;
  lastWidget = Date.now();
  try {
    const [hq, money] = await Promise.all([api<Row>("/hq"), api<Row>("/finance/today").catch(() => null)]);
    const t = hq.tasks || {}, w = hq.water || {};
    const next = ((t.open as Row[]) || [])[0];
    const cur = String(money?.currency || "LKR"), n = (v: unknown) => Math.round(Number(v || 0)).toLocaleString();
    const now = new Date();
    X.setWidgetData(JSON.stringify({
      title: `Sakuna · ${now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}`,
      tasks: t.open_count ? `✅ ${t.open_count} to do${next ? ` · ${next.due ? `${next.due} ` : ""}${next.title}` : ""}` : `✅ All done today (${t.done || 0})`,
      water: `💧 ${n(w.ml)} / ${n(w.target)} ml`,
      money: money ? (money.allowance_day != null ? `💸 ${cur} ${n(money.spent_today)} of ${n(money.allowance_day)} today` : `💸 ${cur} ${n(money.spent_today)} spent today`) : "",
      updated: `Updated ${now.toTimeString().slice(0, 5)} · tap to open`,
    }));
  } catch { lastWidget = 0; }
}

/** "sakuna://quick/water" → "water" (only our own known actions). */
export function quickActionOf(url: string | null | undefined): "water" | "spend" | "ask" | "hq" | "alarm" | "open" | null {
  const m = /^sakuna:\/\/quick\/([a-z_]+)/.exec(url || "");
  return m && ["water", "spend", "ask", "hq", "alarm", "open"].includes(m[1]) ? m[1] as "water" | "spend" | "ask" | "hq" | "alarm" | "open" : null;
}

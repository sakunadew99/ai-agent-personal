/**
 * Phone-only extras from our own native module (no extra packages): the "Sakuna today" home-screen widget (and the taps
 * saved on it), app-icon quick actions and spoken cues. Each is optional: on an older APK (or iOS/web) these quietly do nothing.
 */
import type { ApiRecord as Row } from "./api";
import { Shield } from "./shield";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type Extras = { setWidgetData?(json: string): number; speak?(text: string, lang: string): boolean; stopSpeaking?(): void; setShortcuts?(json: string): number;
  getWidgetTicks?(): string; ackWidgetTicks?(idsJson: string): number };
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
    const [hq, money, snacks, exp] = await Promise.all([api<Row>("/hq"), api<Row>("/finance/today").catch(() => null),
      api<Row>("/snacks/today").catch(() => null), api<Row>("/experiment").catch(() => null)]);
    const t = hq.tasks || {}, w = hq.water || {};
    const next = ((t.open as Row[]) || [])[0];
    const cur = String(money?.currency || "LKR"), n = (v: unknown) => Math.round(Number(v || 0)).toLocaleString();
    const now = new Date();
    X.setWidgetData(JSON.stringify({
      title: `Sakuna · ${now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}`,
      tasks: t.open_count ? `✅ ${t.open_count} to do${next ? ` · ${next.due ? `${next.due} ` : ""}${next.title}` : ""}` : `✅ All done today (${t.done || 0})`,
      water: `💧 ${n(w.ml)} / ${n(w.target)} ml`, water_ml: Math.round(Number(w.ml || 0)), water_target: Math.round(Number(w.target || 0)),
      ...(snacks ? { snacks: Number(snacks.count || 0), snack_target: Number(snacks.target || 3) } : {}),
      exp: exp?.active ? String((exp.active as Row).title || "").slice(0, 60) : "", exp_done: !!(exp?.active as Row | undefined)?.checked_today,
      money: money ? (money.allowance_day != null ? `💸 ${cur} ${n(money.spent_today)} of ${n(money.allowance_day)} today` : `💸 ${cur} ${n(money.spent_today)} spent today`) : "",
      updated: `Updated ${now.toTimeString().slice(0, 5)} · tap to open`,
    }));
  } catch { lastWidget = 0; }
}

/**
 * Widget taps (💧 water, ⚡ snack, 🧪 experiment) saved on the phone while Sakuna was closed: send them, then let the widget
 * forget the ids the server took. Each tap keeps its own id and time, so a resend never counts twice and a tap from last
 * night lands on last night. Returns a short summary ("" when there was nothing to send).
 */
let syncing = false;
export async function syncWidgetTicks(api: Api): Promise<string> {
  if (!X?.getWidgetTicks || !X.ackWidgetTicks || syncing) return "";
  let ticks: { id: string; what: string; at: number }[] = [];
  try { ticks = JSON.parse(X.getWidgetTicks() || "[]"); } catch { return ""; }
  ticks = ticks.filter(t => t && typeof t.id === "string" && ["water", "snack", "experiment"].includes(t.what) && Number.isFinite(t.at)).slice(0, 100);
  if (!ticks.length) return "";
  syncing = true;
  try {
    const r = await api<Row>("/widget/ticks", "POST", { ticks: ticks.map(t => ({ id: t.id, what: t.what, at: new Date(t.at).toISOString() })) });
    X.ackWidgetTicks(JSON.stringify(r.done || []));
    const a = (r.added || {}) as Row;
    const parts = [a.water ? `💧 +${a.water * 250} ml` : "", a.snack ? `⚡ ${a.snack} snack${a.snack > 1 ? "s" : ""}` : "", a.experiment ? "🧪 experiment ticked" : ""].filter(Boolean);
    return parts.length ? `📲 From your widget: ${parts.join(", ")}` : "";
  } catch { return ""; } finally { syncing = false; }
}

const QUICK = ["water", "spend", "ask", "hq", "alarm", "open", "sos", "sounds", "experiment"] as const;
export type QuickAction = (typeof QUICK)[number];
/** "sakuna://quick/water" → "water" (only our own known actions). */
export function quickActionOf(url: string | null | undefined): QuickAction | null {
  const m = /^sakuna:\/\/quick\/([a-z_]+)/.exec(url || "");
  return m && (QUICK as readonly string[]).includes(m[1]) ? m[1] as QuickAction : null;
}

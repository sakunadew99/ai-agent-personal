/**
 * Smart wake alarm: the bridge to our native module (modules/sakuna-alarm). Alarms live and ring on the phone (offline,
 * no AI needed); the app adds the evening extras (morning message, briefing, Sinhala voice) and syncs the wake log.
 */
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import * as SecureStore from "expo-secure-store";
import { File, Paths } from "expo-file-system";
import type { ApiRecord as Row } from "./api";

export type AlarmStep = "math" | "walk" | "shake" | "voice" | "qr" | "photo" | "squats" | "pushups" | "bath" | "random";
export type Alarm = {
  id: string; hour: number; minute: number; days: number[]; enabled: boolean; label: string;
  wake: "standard" | "sunrise" | "gentle"; windowMinutes: number; steps: AlarmStep[];
  mathCount: number; walkSteps: number; reps: number; shakes: number; bathMinutes: number;
  snoozeMax: number; snoozeMinutes: number; guardMinutes: number; speak: boolean;
};
export type AlarmStatus = {
  exact: boolean; fullScreen: boolean; notifications: boolean; battery: boolean; overlay: boolean; camera: boolean;
  activity: boolean; mic: boolean; stepSensor: boolean; speech: boolean; nextAt: number; ringing: boolean; sdk: number; maker: string;
};
export type AlarmSetup = { qr1: string; qr2: string; photoLabels: string[]; photoName: string };
export type WakeEvent = { type: "wake" | "backup" | "guard"; alarmId: string; label?: string; date: string; set?: string; firstAt?: number;
  doneAt?: number; lateMin?: number; snoozes?: number; steps?: string[]; gaveUp?: boolean; passed?: boolean; at: number };

type Native = {
  getAlarms(): string; saveAlarm(json: string): string; setEnabled(id: string, on: boolean): string; deleteAlarm(id: string): string;
  testAlarm(id: string, seconds: number): boolean; getStatus(): AlarmStatus; getSetup(): string; startSetup(kind: string): boolean;
  clearSetup(kind: string): string; getEvents(): string; setExtras(json: string): boolean; openSettings(which: string): boolean;
};
export const AlarmNative: Native | null = Platform.OS === "android" ? requireOptionalNativeModule<Native>("SakunaAlarm") : null;

const parse = <T,>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };
export const listAlarms = (): Alarm[] => (AlarmNative ? parse<Alarm[]>(AlarmNative.getAlarms(), []) : []);
export const getSetup = (): AlarmSetup => (AlarmNative ? parse<AlarmSetup>(AlarmNative.getSetup(), { qr1: "", qr2: "", photoLabels: [], photoName: "" }) : { qr1: "", qr2: "", photoLabels: [], photoName: "" });
export const wakeEvents = (): WakeEvent[] => (AlarmNative ? parse<WakeEvent[]>(AlarmNative.getEvents(), []) : []);

export const STEP_INFO: Record<AlarmStep, { icon: string; label: string; camera?: boolean }> = {
  math: { icon: "🧮", label: "Math" }, walk: { icon: "🚶", label: "Walk" }, shake: { icon: "📳", label: "Shake" },
  voice: { icon: "🗣", label: "Tongue twister" }, qr: { icon: "📷", label: "Bathroom code", camera: true },
  photo: { icon: "📸", label: "Photo proof", camera: true }, squats: { icon: "🦵", label: "Squats", camera: true },
  pushups: { icon: "💪", label: "Pushups", camera: true }, bath: { icon: "🛁", label: "Bath first", camera: true },
  random: { icon: "🎲", label: "Random" },
};
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function newAlarm(): Alarm {
  return { id: `a${Date.now().toString(36)}`, hour: 6, minute: 30, days: [1, 2, 3, 4, 5], enabled: true, label: "", wake: "sunrise",
    windowMinutes: 0, steps: ["walk", "math"], mathCount: 3, walkSteps: 30, reps: 10, shakes: 30, bathMinutes: 10,
    snoozeMax: 2, snoozeMinutes: 9, guardMinutes: 20, speak: true };
}

export const hhmm = (a: { hour: number; minute: number }) => `${String(a.hour).padStart(2, "0")}:${String(a.minute).padStart(2, "0")}`;
export function daysText(days: number[]): string {
  if (!days.length) return "Once";
  if (days.length === 7) return "Every day";
  if (days.join() === "1,2,3,4,5") return "Weekdays";
  if (days.join() === "6,7") return "Weekends";
  return days.map(d => DAY_NAMES[d - 1]).join(" ");
}
export function stepsText(a: Alarm): string {
  return a.steps.map(s => {
    const i = STEP_INFO[s]; if (!i) return s;
    const n = s === "math" ? ` ×${a.mathCount}` : s === "walk" ? ` ${a.walkSteps}` : s === "shake" ? ` ${a.shakes}` : s === "squats" || s === "pushups" ? ` ${a.reps}` : s === "bath" ? ` ${a.bathMinutes}m` : "";
    return `${i.icon} ${i.label}${n}`;
  }).join(" → ");
}
export function untilText(at: number): string {
  if (!at) return "No alarm set";
  const m = Math.max(0, Math.round((at - Date.now()) / 60000));
  const d = new Date(at);
  return `${d.toLocaleDateString([], { weekday: "short" })} ${d.toTimeString().slice(0, 5)} · in ${m >= 60 ? `${Math.floor(m / 60)} h ` : ""}${m % 60} min`;
}

/** Wake streak and the week, from the phone's own log (plain counting, no AI). */
export function wakeStats(events = wakeEvents()) {
  const wakes = events.filter(e => e.type === "wake" || e.type === "backup").sort((a, b) => a.at - b.at);
  const failedGuard = new Set(events.filter(e => e.type === "guard" && e.passed === false).map(e => e.date));
  const onTime = (e: WakeEvent) => !e.gaveUp && (e.lateMin ?? 0) <= 15 && !failedGuard.has(e.date) && e.type === "wake";
  let streak = 0, best = 0, run = 0;
  for (const e of wakes) { if (onTime(e)) { run++; best = Math.max(best, run); } else run = 0; }
  streak = run;
  const weekAgo = Date.now() - 7 * 86400000;
  const week = wakes.filter(e => e.at >= weekAgo);
  const last30 = wakes.slice(-30);
  return {
    streak, best, total: wakes.length,
    onTimeRate: last30.length ? Math.round(last30.filter(onTime).length / last30.length * 100) : null,
    weekWakes: week.filter(e => e.type === "wake").length,
    weekSnoozes: week.reduce((n, e) => n + (e.snoozes || 0), 0),
    weekRelapses: events.filter(e => e.type === "guard" && e.passed === false && e.at >= weekAgo).length,
    weekGiveUps: week.filter(e => e.gaveUp).length,
    avgLate: week.length ? Math.round(week.reduce((n, e) => n + (e.lateMin || 0), 0) / week.length) : null,
  };
}

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const LANG_KEY = "sakuna.wakeLang";
export const getWakeLang = async () => ((await SecureStore.getItemAsync(LANG_KEY).catch(() => null)) === "si" ? "si" : "en") as "en" | "si";
export const setWakeLang = (l: "en" | "si") => SecureStore.setItemAsync(LANG_KEY, l).catch(() => undefined);

function b64ToBytes(b64: string): Uint8Array {
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Evening prep: tomorrow's morning message + briefing (and a Sinhala voice file if chosen) saved ON THE PHONE, so the
 * alarm can read them at wake-up without internet. Safe to call often; does nothing without an upcoming alarm.
 */
export async function prepareMorning(api: Api, force = false): Promise<boolean> {
  if (!AlarmNative) return false;
  try {
    const st = AlarmNative.getStatus();
    if (!st.nextAt || st.nextAt - Date.now() > 36 * 3600_000) return false;
    const d = new Date(st.nextAt);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const key = `sakuna.wakePrep.${date}`;
    if (!force && (await SecureStore.getItemAsync(key).catch(() => null))) return true;
    const lang = await getWakeLang();
    const stats = wakeStats();
    const r = await api<Row>(`/wake/prepare?day=${date}&wake=${d.toTimeString().slice(0, 5)}&lang=${lang}&streak=${stats.streak}`);
    let audioPath = "";
    if (r.audio_b64) {
      try { const f = new File(Paths.document, `wake-voice-${date}.${r.audio_ext || "flac"}`); f.write(b64ToBytes(String(r.audio_b64))); audioPath = f.uri; } catch { audioPath = ""; }
    }
    AlarmNative.setExtras(JSON.stringify({ date, text: r.text || "", lines: r.lines || [], lang: r.lang || lang, name: r.name || "", audioPath }));
    await SecureStore.setItemAsync(key, "1").catch(() => undefined);
    return true;
  } catch { return false; }
}

/** Sends new wake-ups to the server (streak points + the weekly coach). Only what's listed in WakeEvent; no sensor data. */
export async function syncWakeEvents(api: Api): Promise<Row | null> {
  if (!AlarmNative) return null;
  try {
    const since = Number(await SecureStore.getItemAsync("sakuna.wakeSynced").catch(() => null)) || 0;
    const fresh = wakeEvents().filter(e => e.at > since).slice(-60);
    if (!fresh.length) return null;
    const out = await api<Row>("/wake/events", "POST", { events: fresh.map(e => ({ type: e.type, date: e.date, set: e.set ?? null, late_min: e.lateMin ?? null,
      snoozes: e.snoozes ?? 0, gave_up: !!e.gaveUp, passed: e.passed ?? null, steps: (e.steps || []).slice(0, 3), at: e.at })) });
    await SecureStore.setItemAsync("sakuna.wakeSynced", String(Math.max(...fresh.map(e => e.at)))).catch(() => undefined);
    return out;
  } catch { return null; }
}

/**
 * Meditation timer and eye / body checks: bridges to our native modules. Bells, the audio breath guide and background
 * sound come from the sounds service (modules/sakuna-shield), so they ring with the screen off. Camera checks run in
 * modules/sakuna-alarm with Google ML Kit's bundled face model, on the phone. Only numbers go to the server.
 * On an older APK (or iOS / web) `canMeditate()` and `canCheck()` are false and the screens say so.
 */
import { PermissionsAndroid, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

import { AlarmNative } from "./alarm";
import { Shield } from "./shield";

type ShieldMed = {
  meditate?(json: string): string; meditationResult?(): string; clearMeditationResult?(): boolean; previewBell?(kind: string, volume: number): boolean;
  eyeBreaks?(): string; setEyeBreaks?(on: boolean, minutes: number): string; soundStatus?(): string; stopSound?(): string; pauseSound?(): string;
};
type AlarmChecks = { openCheck?(json: string): boolean; checkResult?(): string; clearCheckResult?(): boolean; checkCalibration?(): string; clearCalibration?(): string };
const S = Shield as unknown as ShieldMed | null;
const A = AlarmNative as unknown as AlarmChecks | null;
const parse = <T,>(s: string | undefined | null, fallback: T): T => { try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; } };
const call = (fn: () => string | undefined): string => { try { return fn() || ""; } catch (e) { return e instanceof Error ? e.message : "That didn't start"; } };

export const canMeditate = () => !!S?.meditate;
export const canCheck = () => !!A?.openCheck;
export const canEyeBreaks = () => !!S?.eyeBreaks;

// ------------------------------------------------------------------ practices
export type Practice = "silent" | "pacer" | "counting" | "body_scan" | "kindness";
export type Pace = "resonance" | "box" | "478" | "sigh";
export type Bell = "bowl" | "bell" | "wood";
export type Noise = "" | "brown" | "pink" | "white" | "ocean";

export const PRACTICES: Record<Practice, { label: string; about: string }> = {
  silent: { label: "🧘 Silent", about: "Sit, breathe, come back to the breath when the mind wanders. Bells mark the start, the intervals and the end." },
  pacer: { label: "🌬 Breath pacer", about: "Breathe with the circle (and a soft rising / falling tone with eyes closed). About 6 breaths a minute is the pace used in heart-rate-variability training." },
  counting: { label: "🔢 Breath counting", about: "Tap on each out-breath 1 to 8, hold the button on 9, then start again. Lost count? Tap \"Lost count\": noticing is the practice." },
  body_scan: { label: "🫁 Body scan", about: "A soft bell moves your attention through the body, from the feet to the head." },
  kindness: { label: "💚 Loving-kindness", about: "Wish yourself and others well, one person at a time: may you be safe, healthy and at ease." },
};
export const PACES: Record<Pace, { label: string; pattern: [number, number, number, number]; words: [string, string, string, string] }> = {
  resonance: { label: "Calm 6 / min", pattern: [4, 0, 6, 0], words: ["Breathe in", "", "Breathe out", ""] },
  box: { label: "Box 4-4-4-4", pattern: [4, 4, 4, 4], words: ["Breathe in", "Hold", "Breathe out", "Hold"] },
  "478": { label: "4-7-8", pattern: [4, 7, 8, 0], words: ["Breathe in", "Hold", "Breathe out slowly", ""] },
  sigh: { label: "Sigh (in, top up, long out)", pattern: [3, 1, 7, 0], words: ["Breathe in", "Top up", "Long breath out", ""] },
};
export const BODY_SCAN = ["Settle in. Feel the whole body sitting here.", "Feet and toes: warmth, pressure, tingling, or nothing at all.",
  "Lower legs and knees.", "Thighs and hips: let them be heavy.", "Lower back and belly: feel the belly move with each breath.",
  "Chest and upper back.", "Hands and arms, all the way to the shoulders.", "Neck and throat: let them soften.",
  "Face: jaw, cheeks, eyes, forehead.", "The whole body breathing, from head to toe."];
export const KINDNESS = ["Yourself: may I be safe, may I be healthy, may I live with ease.", "Someone you love: may you be safe, healthy and at ease.",
  "A good friend: may you be happy.", "Someone you hardly know: may you be well.", "Someone difficult: may you be free from suffering.",
  "Everyone, everywhere: may all beings be safe, healthy and at ease."];
export const stepsFor = (p: Practice) => (p === "body_scan" ? BODY_SCAN : p === "kindness" ? KINDNESS : []);

export type Setup = {
  practice: Practice; minutes: number; warmup: number; every: number; bell: Bell; noise: Noise; haptic: boolean; silent: boolean;
  pace: Pace; eyes: boolean; nudge: boolean;
};
export const DEFAULT_SETUP: Setup = { practice: "silent", minutes: 10, warmup: 10, every: 0, bell: "bowl", noise: "", haptic: true, silent: false,
  pace: "resonance", eyes: false, nudge: true };

/** The native plan: cue times (guided steps) spread evenly; the pacer pattern only for the pacer. */
export function planFor(s: Setup, id: string) {
  const seconds = Math.max(0, Math.round(s.minutes * 60));
  const steps = stepsFor(s.practice);
  const cues = steps.length && seconds ? steps.slice(1).map((_, i) => Math.round(((i + 1) * seconds) / steps.length)) : [];
  return { id, title: s.practice === "silent" ? "Meditation" : PRACTICES[s.practice].label.replace(/^\S+\s/, ""), warmup: s.warmup, seconds, every: s.every * 60, cues, bell: s.bell,
    noise: s.noise, noiseLevel: 0.35, silent: s.silent, haptic: s.haptic, pace: s.practice === "pacer" ? PACES[s.pace].pattern : [] };
}

/** Which guided step is on now, from the practised seconds. */
export function stepAt(practice: Practice, elapsed: number, seconds: number): number {
  const steps = stepsFor(practice);
  if (!steps.length || !seconds) return 0;
  return Math.min(steps.length - 1, Math.floor((elapsed * steps.length) / seconds));
}

// ------------------------------------------------------------------ the running sit
export type SitStatus = { id: string; phase: "warmup" | "practice" | "closing" | "done"; elapsed: number; seconds: number; warmup_left: number; started_at: number };
export type SitResult = { id: string; started_at: number; ended_at: number; seconds: number; planned: number; completed: boolean };

export const startSit = (plan: ReturnType<typeof planFor>) => call(() => S?.meditate?.(JSON.stringify(plan)));
export const stopSit = () => call(() => S?.stopSound?.());
export const pauseSit = () => call(() => S?.pauseSound?.());
export const previewBell = (b: Bell) => { try { S?.previewBell?.(b, 0.8); } catch { /* ignore */ } };
export function sitStatus(): { sit: SitStatus | null; paused: boolean } {
  const st = parse<{ paused?: boolean; meditation?: SitStatus }>(S?.soundStatus?.(), {});
  return { sit: st.meditation ?? null, paused: !!st.paused };
}
export const sitResult = (): SitResult | null => parse<SitResult | null>(S?.meditationResult?.(), null);
export const clearSitResult = () => { try { S?.clearMeditationResult?.(); } catch { /* ignore */ } };

/** What JS knew when the sit started (practice, before-check), kept on the phone so a sit that ends while Sakuna is
 *  closed can still be saved with its before-check. */
export type Before = { mood?: number; stress?: number; hr?: number; hrv?: number; finger?: boolean };
export type Pending = { id: string; setup: Setup; before: Before; startedAt: number };
const PENDING = "sakuna.meditationPending";
export const savePending = (p: Pending) => SecureStore.setItemAsync(PENDING, JSON.stringify(p)).catch(() => undefined);
export const loadPending = async (): Promise<Pending | null> => parse<Pending | null>(await SecureStore.getItemAsync(PENDING).catch(() => null), null);
export const clearPending = () => SecureStore.deleteItemAsync(PENDING).catch(() => undefined);
const SETUP = "sakuna.meditationSetup";
export const loadSetup = async (): Promise<Setup> => ({ ...DEFAULT_SETUP, ...parse<Partial<Setup>>(await SecureStore.getItemAsync(SETUP).catch(() => null), {}) });
export const saveSetup = (s: Setup) => SecureStore.setItemAsync(SETUP, JSON.stringify(s)).catch(() => undefined);

// ------------------------------------------------------------------ camera checks
export type CheckMode = "blink" | "distance" | "meditate" | "pulse";
export type CheckResult = {
  mode: CheckMode; at: number; seconds: number; valid?: boolean;
  blinks?: number; per_min?: number; face_s?: number; fps?: number; long_closures?: number;
  cm?: number; close_pct?: number; calibrated?: boolean; samples?: number;
  bpm?: number; quality?: "good" | "fair" | "poor"; rmssd?: number; context?: string;
  id?: string; eyes_closed_pct?: number; face_pct?: number; nods?: number;
};

async function cameraAllowed(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const p = PermissionsAndroid.PERMISSIONS.CAMERA;
  if (await PermissionsAndroid.check(p)) return true;
  return (await PermissionsAndroid.request(p, { title: "Camera for the check", message: "Sakuna looks at your face (or fingertip) on this phone only. Frames are analysed and dropped; only the numbers are kept.",
    buttonPositive: "Allow" })) === PermissionsAndroid.RESULTS.GRANTED;
}

/** Opens a camera check. "" when it opened, otherwise a short reason. */
export async function openCheck(mode: CheckMode, opts: { id?: string; endsAt?: number; nudge?: boolean; context?: string } = {}): Promise<string> {
  if (!canCheck()) return "This needs the newest Sakuna APK.";
  if (!(await cameraAllowed())) return "Camera permission is off.";
  return call(() => { A?.openCheck?.(JSON.stringify({ mode, ...opts })); return ""; });
}

/** The last finished check, read once (it is cleared after reading). */
export function takeCheckResult(): CheckResult | null {
  const r = parse<CheckResult | null>(A?.checkResult?.(), null);
  if (r) try { A?.clearCheckResult?.(); } catch { /* ignore */ }
  return r;
}
export const distanceCalibrated = (): boolean => parse<{ calibrated?: boolean }>(A?.checkCalibration?.(), {}).calibrated === true;
export const clearDistanceCalibration = () => { try { A?.clearCalibration?.(); } catch { /* ignore */ } };

// ------------------------------------------------------------------ 20-20-20 eye breaks
export type EyeBreaks = { on: boolean; minutes: number; today: number; running: boolean };
export const eyeBreaks = (): EyeBreaks | null => (S?.eyeBreaks ? parse<EyeBreaks | null>(S.eyeBreaks(), null) : null);
export const setEyeBreaks = (on: boolean, minutes: number): EyeBreaks | null => (S?.setEyeBreaks ? parse<EyeBreaks | null>(S.setEyeBreaks(on, minutes), null) : null);

// ------------------------------------------------------------------ what the numbers mean (plain rules, not medical advice)
export function blinkText(perMin: number): { tone: "green" | "amber" | "red"; text: string } {
  if (perMin >= 12) return { tone: "green", text: "A healthy blink rate while reading on a screen." };
  if (perMin >= 7) return { tone: "amber", text: "On the low side, which is common on screens. Try 20-20-20 breaks and a few slow, full blinks now and then." };
  return { tone: "red", text: "Low. Screens often cut blinking a lot. Take 20-20-20 breaks, blink fully, hold the phone further away, and see an eye doctor if your eyes often feel dry or sore." };
}
export function distanceText(cm: number, closePct: number): { tone: "green" | "amber" | "red"; text: string } {
  if (cm >= 40 && closePct < 20) return { tone: "green", text: "A comfortable distance for your eyes." };
  if (cm >= 30) return { tone: "amber", text: "A bit close. Try holding the phone a little further away, about 40 cm, and enlarge the text if needed." };
  return { tone: "red", text: "Close. Long reading under 30 cm makes the eyes work harder. Hold it further away, raise the text size, and take 20-20-20 breaks." };
}
export const newSitId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

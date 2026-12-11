/**
 * Focus & sleep sounds and offline podcasts, played by our own native module (no extra packages, no streaming):
 * white / pink / brown noise and ocean waves are generated on the phone; podcast episodes play from files you
 * downloaded. A sleep timer fades out and stops by itself. On an older APK (or iOS/web) `canPlay` is false.
 */
import { Shield } from "./shield";

type Native = {
  playNoise?(kind: string, minutes: number, volume: number): string; playDownload?(id: string, minutes: number): string;
  pauseSound?(): string; stopSound?(): string; seekSound?(deltaMs: number): string; setSoundTimer?(minutes: number): string;
  soundStatus?(): string; startDownload?(id: string, url: string, title: string, show: string): string; getDownloads?(): string;
  deleteDownload?(id: string): boolean;
};
const N = Shield as unknown as Native | null;

export const NOISES = [
  { key: "brown", label: "🟤 Brown", about: "Deep and soft, like a waterfall far away. The favourite for sleep." },
  { key: "pink", label: "🌸 Pink", about: "Balanced, like steady rain. Good for focus and for sleep." },
  { key: "white", label: "⚪ White", about: "Bright hiss that covers voices and traffic. Keep it quiet." },
  { key: "ocean", label: "🌊 Ocean", about: "Waves rising and falling every few seconds. Breathe with them." },
] as const;
export type Noise = (typeof NOISES)[number]["key"];

export type SoundStatus = { playing: boolean; paused: boolean; kind: string; id: string; title: string; ends_at: number; position?: number; duration?: number };
export type Download = { id: string; title: string; show: string; bytes: number; at: number; position: number };
export type DownloadJob = { id: string; progress: number; error: string };

export const canPlay = () => !!N?.playNoise;
export const canDownload = () => !!N?.startDownload;

const call = (fn: () => string | undefined): string => { try { return fn() || ""; } catch (e) { return e instanceof Error ? e.message : "The player didn't start"; } };

/** "" when it started, otherwise a short reason. minutes 0 = no timer. */
export const playNoise = (kind: Noise, minutes: number, volume = 0.6) => call(() => N?.playNoise?.(kind, minutes, volume));
export const playDownload = (id: string, minutes: number) => call(() => N?.playDownload?.(id, minutes));
export const pauseSound = () => call(() => N?.pauseSound?.());
export const stopSound = () => call(() => N?.stopSound?.());
export const seekSound = (deltaMs: number) => call(() => N?.seekSound?.(deltaMs));
export const setSoundTimer = (minutes: number) => call(() => N?.setSoundTimer?.(minutes));

export function soundStatus(): SoundStatus | null {
  try { return N?.soundStatus ? JSON.parse(N.soundStatus()) as SoundStatus : null; } catch { return null; }
}

/** A stable short id for an episode link (the same episode is never downloaded twice). */
export function episodeId(url: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < url.length; i++) { const c = url.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822507); }
  return `ep-${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export const startDownload = (url: string, title: string, show: string) =>
  call(() => N?.startDownload?.(episodeId(url), url, title.slice(0, 200), show.slice(0, 120)));

export function downloads(): { files: Download[]; active: DownloadJob[]; free_mb: number } {
  try { return N?.getDownloads ? JSON.parse(N.getDownloads()) : { files: [], active: [], free_mb: 0 }; } catch { return { files: [], active: [], free_mb: 0 }; }
}
export const deleteDownload = (id: string) => { try { return !!N?.deleteDownload?.(id); } catch { return false; } };

export const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
export const hhmm = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

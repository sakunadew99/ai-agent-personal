import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import { DAY_SHORT } from "./dates";

/** Typed wrapper around the native Sakuna Shield module (Android only; null elsewhere, e.g. Expo Go). */
export type StrictMethod = "timer" | "schedule" | "charger" | "partner";
export type ShieldStatus = {
  accessibility: boolean;
  usageAccess: boolean;
  charging: boolean;
  sessionActive: boolean;
  sessionEndsAt: number;
  sessionListIds: string[];
  activeListIds: string[];
  strict: boolean;
  strictMethod: StrictMethod | "";
  strictEndsAt: number;
  strictHoldUntil?: number; // schedule method: can't end before this (end of the block running/next at start), ms; 0 = none
  nextBlockEnd?: number;    // end of the scheduled block running now or next (ms), 0 = none in the next 2 months
  exitAvailableAt: number; // timer only: 0 = no early exit requested, else when it opens (ms)
  strictBlockedReason: string | null; // null = Strict Mode may be turned off now
  blocksToday: number;
  pauseToday?: { shown: number; opened: number; skipped: number };
};

/** days: 1 = Monday … 7 = Sunday; start/end in minutes from midnight (start > end runs overnight). */
export type Schedule = { days: number[]; start: number; end: number; from?: string | null; until?: string | null };
export type ListMode = "manual" | "always" | "schedule";
export type BlockList = {
  id: string;
  name: string;
  mode: ListMode;
  schedule: Schedule | null;
  apps: string[];
  domains: string[];
  keywords: string[];
  newApps: boolean;
  newAppsSince: number;
  adult: boolean;
  purchases: boolean;
  unsupportedBrowsers: boolean;
  shorts?: boolean;
  pause?: boolean;          // "Pause before opening": a breath and a choice instead of a hard block
};

export type AppCategory = "social" | "games" | "entertainment" | "creativity" | "education" | "health" | "productivity" | "news" | "shopping" | "travel" | "other";
export type AppInfo = { packageName: string; label: string; category: AppCategory };
export type Mark = "distracting" | "neutral" | "productive";
export type DayInsights =
  | { available: false }
  | {
      available: true;
      dayStart: number;
      totalMinutes: number;
      hourly: number[]; // 24 values, minutes
      hourlyApps?: (AppInfo & { minutes: number })[][]; // 24 lists, top 3 apps per hour
      apps: (AppInfo & { minutes: number })[];
      pickups: number;
      continuousMinutes: number;
      longestFocusMinutes: number | null;
      peakHour: number | null;
    };

/** Phone-based sleep estimate for the night before a day (longest screen-off stretch 20:00-12:00, short check-ins merged). */
export type SleepWindow = { available: boolean; detected?: boolean; lastUse?: number; firstUse?: number; stillAsleep?: boolean; coreMinutes?: number;
  spanMinutes?: number; interruptions?: { at: number; minutes: number }[]; reason?: string };

type NativeShield = {
  getStatus(): ShieldStatus;
  openAccessibilitySettings(): void;
  openUsageAccessSettings(): void;
  getLists(): string;
  saveList(json: string): string;
  deleteList(id: string): string;
  startSession(minutes: number, listIds: string[]): ShieldStatus;
  endSession(): ShieldStatus;
  startStrict(method: StrictMethod, minutes: number): ShieldStatus;
  requestStrictExit(): ShieldStatus;
  endStrict(): ShieldStatus;
  startStrictPartner?(pin: string, minutes: number): ShieldStatus;   // older APKs don't have it
  endStrictWithPin?(pin: string): ShieldStatus;
  getAppMarks(): Record<string, Mark>;
  setAppMark(pkg: string, mark: Mark | ""): Record<string, Mark>;
  getInstalledApps(): Promise<AppInfo[]>;
  getInsights(daysAgo: number): Promise<DayInsights>;
  getSleepWindow?(daysAgo: number): Promise<SleepWindow>;
  privateDns?(): string;                                          // newer APKs: is the adult-site filter (Private DNS) on?
  setFilterWatch?(on: boolean): string;
  openNetworkSettings?(): void;
};

export const Shield: NativeShield | null = Platform.OS === "android" ? requireOptionalNativeModule<NativeShield>("SakunaShield") : null;

/** The phone's Private DNS: which host is in use and whether it's a known adult-site filter. Read on the phone only. */
export type FilterStatus = { online: boolean; active: boolean; host: string; filter: string; on: boolean; watch: boolean; offToday: number };
export function filterStatus(): FilterStatus | null {
  try { return Shield?.privateDns ? JSON.parse(Shield.privateDns()) as FilterStatus : null; } catch { return null; }
}
export function setFilterWatch(on: boolean): FilterStatus | null {
  try { return Shield?.setFilterWatch ? JSON.parse(Shield.setFilterWatch(on)) as FilterStatus : null; } catch { return null; }
}

export const parseLists = (json: string): BlockList[] => { try { return JSON.parse(json) as BlockList[]; } catch { return []; } };

export const CATEGORY_LABEL: Record<AppCategory, string> = {
  social: "Social media", games: "Games", entertainment: "Entertainment", creativity: "Creativity", education: "Education",
  health: "Health & Fitness", productivity: "Productivity", news: "News & Books", shopping: "Shopping & Food", travel: "Travel & Maps", other: "Other apps",
};
export const CATEGORY_ICON: Record<AppCategory, string> = {
  social: "💬", games: "🎮", entertainment: "🎵", creativity: "🎨", education: "🎓", health: "❤️", productivity: "✈️", news: "📚", shopping: "🛒", travel: "🗺️", other: "📦",
};
export const CATEGORY_ORDER: AppCategory[] = ["social", "games", "entertainment", "creativity", "education", "health", "productivity", "news", "shopping", "travel", "other"];

/** Default mark when the user hasn't chosen one. */
export function defaultMark(category: AppCategory): Mark {
  if (category === "social" || category === "games" || category === "entertainment") return "distracting";
  if (category === "productivity" || category === "education") return "productive";
  return "neutral";
}

export { DAY_SHORT, duration as hm } from "./dates";
export function clockMin(min: number) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
export function clock(ms: number) { return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
/** "6:00 pm" today, otherwise "Sun 30 Nov, 6:00 pm". */
export function whenText(ms: number) {
  const d = new Date(ms), now = new Date();
  return d.toDateString() === now.toDateString() ? clock(ms) : `${d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${clock(ms)}`;
}
export function scheduleText(s: Schedule | null) {
  if (!s || !s.days.length) return "No days";
  const days = s.days.length === 7 ? "Every day" : s.days.join(",") === "1,2,3,4,5" ? "Mon–Fri" : s.days.join(",") === "6,7" ? "Weekends" : s.days.map(d => DAY_SHORT[d - 1]).join(" ");
  const range = s.from || s.until ? ` · ${s.from ? new Date(`${s.from}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short" }) : "now"}–${s.until ? new Date(`${s.until}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short" }) : "no end"}` : "";
  return `${days} · ${s.start === s.end ? "all day" : `${clockMin(s.start)}–${clockMin(s.end)}`}${range}`;
}
/** Native errors arrive as "Call to function … has been rejected.\n→ Caused by: <our message>". Keep our message. */
export function errorText(reason: unknown) {
  if (!(reason instanceof Error)) return "Something went wrong";
  const parts = reason.message.split("Caused by:");
  return parts[parts.length - 1].trim() || "Something went wrong";
}

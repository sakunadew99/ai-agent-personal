/** Shared date and time helpers (one copy instead of several per screen). All use the phone's local time. */

/** Local calendar day as YYYY-MM-DD (not UTC: 00:30 in Colombo is still "today"). */
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "HH:MM" of a Date. */
export const timeOfDay = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** "HH:MM" from a server time string like "07:30:00" (empty when missing). */
export const hhmm = (t?: unknown) => (t ? String(t).slice(0, 5) : "");

/** A duration in minutes as "45m" or "2h 5m". */
export const duration = (minutes: number) => {
  const m = Math.round(minutes);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

/** A countdown in seconds as "MM:SS". */
export const mmss = (sec: number) => `${String(Math.floor(Math.max(0, sec) / 60)).padStart(2, "0")}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;

/** A YYYY-MM-DD day as "10 Dec 2026" ("—" when missing). Noon avoids time-zone day shifts. */
export const dayLabel = (day?: unknown) => day ? new Date(`${String(day).slice(0, 10)}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—";

/** Monday-first day names. */
export const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_2 = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Shared date and time helpers for the website (one copy instead of several per page). Browser local time. */

/** Local calendar day as YYYY-MM-DD. */
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** "HH:MM" from a server time string like "07:30:00" (empty when missing). */
export const hhmm = (t?: unknown) => (t ? String(t).slice(0, 5) : "");

/** A duration in minutes as "45m" or "2h 5m". */
export const duration = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

/** A YYYY-MM-DD day as "10 Dec 2026" ("—" when missing). Noon avoids time-zone day shifts. */
export const dayLabel = (d?: string | null) => d ? new Date(`${d}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—";

/** Monday-first day names. */
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_2 = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

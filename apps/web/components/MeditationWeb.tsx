"use client";
/* Meditation and eye / body checks on the web: progress, the daily program, recent sits and the phone's check readings.
   The timer, bells and camera checks run on the phone (screen off, camera on the phone only). Private: never sent to AI. */
import { useCallback, useEffect, useState } from "react";
import { apiRequest as call, errorText as errText } from "@/lib/api";
import { isoDay as iso } from "@/lib/dates";
import { Bars, Card, Hero, Stat } from "./Charts";

type Summary = {
  today_minutes: number; week_minutes: number; streak: number; best_streak: number; sessions: number; total_minutes: number;
  days: { day: string; minutes: number }[];
  mood: { n: number; change: number } | null; stress: { n: number; change: number } | null; heart: { n: number; change: number } | null;
  hrv: { n: number; change: number } | null; counting: { n: number; resets_per_10: number; rounds: number; trend: number[] } | null;
  eyes: { n: number; closed_pct: number; nods: number } | null;
  program: { start: string; target_minutes: number; weeks: number; total_days: number; day: number; week: number; days_done: number;
    today_minutes: number; today_done: boolean; started: boolean; finished: boolean; days_left: number } | null;
};
type Sit = { id: string; practice: string; started_at: string; minutes: number; completed: boolean; mood_before: number | null; mood_after: number | null;
  hr_before: number | null; hr_after: number | null; eyes_closed_pct: number | null };
type Item = { latest: { value: number; measured_at: string }; avg30: number | null; n30: number; series: { at: string; value: number }[] } | null;
type Checks = { blink: Item; distance: Item; pulse: Item };

const PRACTICE: Record<string, string> = { silent: "🧘 Silent", pacer: "🌬 Breath pacer", counting: "🔢 Breath counting", body_scan: "🫁 Body scan", kindness: "💚 Loving-kindness" };
const FACES = ["", "😞", "🙁", "😐", "🙂", "😄"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const signed = (n: number, unit = "") => `${n > 0 ? "+" : ""}${n}${unit}`;
const when = (s: string) => new Date(s).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export function MeditationPage({ token }: { token: string }) {
  const [s, setS] = useState<Summary | null>(null);
  const [sits, setSits] = useState<Sit[]>([]);
  const [checks, setChecks] = useState<Checks | null>(null);
  const [note, setNote] = useState("");
  const [target, setTarget] = useState(13);
  const [weeks, setWeeks] = useState(8);
  const load = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([call<Summary>("/meditation/summary", token), call<Sit[]>("/meditation/sessions?limit=20", token),
        call<Checks>("/body-checks/summary", token)]);
      setS(a); setSits(b); setChecks(c);
    } catch (e) { setNote(errText(e)); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const program = (start: string | null) => void call("/meditation/program", token, json("PUT", { start, target_minutes: target, weeks }))
    .then(() => { setNote(start ? "Program started." : "Program ended."); void load(); }).catch(e => setNote(errText(e)));
  const remove = (x: Sit) => { if (window.confirm(`Delete the ${x.minutes} min sit on ${when(x.started_at)}?`)) void call(`/meditation/sessions/${x.id}`, token, json("DELETE")).then(load).catch(e => setNote(errText(e))); };

  const pg = s?.program;
  const item = (label: string, it: Item | undefined, unit: string) => <div style={{ flex: 1, minWidth: 180 }}>
    <b>{label}</b>
    {it ? <p className="d-note">Latest {it.latest.value} {unit} · {when(it.latest.measured_at)}{it.avg30 !== null ? ` · 30-day average ${it.avg30}` : ""}</p>
      : <p className="d-note">No readings yet. Measure on the phone.</p>}
  </div>;

  return <div className="d-dash">
    <Hero kicker="🧘 Meditation" title="Sit a little every day"
      sub="The timer, bells (they ring with the screen off) and the camera checks run on your phone. Here: your progress. Private: nothing here goes to the AI."/>
    {note && <p className="d-note">{note}</p>}
    {!s ? <p className="d-note">Loading…</p> : <>
      <div className="d-row" style={{ gap: 12 }}>
        <Stat label="Today" value={`${Math.round(s.today_minutes)} min`} icon="🧘" tone={s.today_minutes ? "solid" : "plain"}/>
        <Stat label="This week" value={`${Math.round(s.week_minutes)} min`} icon="📅"/>
        <Stat label="Streak" value={`${s.streak} days`} hint={`Best ${s.best_streak}`} icon="🔥"/>
        <Stat label="All time" value={`${s.total_minutes} min`} hint={`${s.sessions} sits`} icon="⏱"/>
      </div>
      <Card title="Last 7 days">
        <Bars data={s.days.map(d => ({ label: DOW[new Date(`${d.day}T12:00:00`).getDay()], value: d.minutes }))}
          goal={pg && pg.started && !pg.finished ? pg.target_minutes : undefined} format={n => `${Math.round(n)} min`}/>
      </Card>
      <Card title="Daily program">
        {pg ? <>
          <p><b>{pg.finished ? "🎉 Program finished" : pg.started ? `Day ${pg.day} of ${pg.total_days} · week ${pg.week}` : `Starts ${pg.start}`}</b></p>
          <p className="d-note">{pg.days_done} of {pg.total_days} days with {pg.target_minutes}+ minutes.{pg.today_done ? " ✓ Today is done." : ""}</p>
          <button className="d-btn ghost" onClick={() => { if (window.confirm("End the program? Your sits stay saved.")) program(null); }}>End the program</button>
        </> : <>
          <p className="d-note">In one small trial, beginners doing 13 minutes a day saw better mood, attention and memory after 8 weeks, but not after 4.</p>
          <div className="d-row">
            <select value={target} onChange={e => setTarget(Number(e.target.value))}>{[5, 10, 13, 20].map(m => <option key={m} value={m}>{m} min a day</option>)}</select>
            <select value={weeks} onChange={e => setWeeks(Number(e.target.value))}>{[4, 8, 12].map(w => <option key={w} value={w}>{w} weeks</option>)}</select>
            <button className="d-btn" onClick={() => program(iso(new Date()))}>Start today</button>
          </div>
        </>}
      </Card>
      {(s.mood || s.stress || s.heart || s.hrv) && <Card title="Before vs after (last 30 days)">
        {s.mood && <p>Mood: {signed(s.mood.change)} on average ({s.mood.n} sits)</p>}
        {s.stress && <p>Stress: {signed(s.stress.change)} on average ({s.stress.n} sits)</p>}
        {s.heart && <p>Heart rate: {signed(s.heart.change, " bpm")} on average ({s.heart.n} sits)</p>}
        {s.hrv && <p>HRV: {signed(s.hrv.change, " ms")} on average ({s.hrv.n} sits)</p>}
        <p className="d-note">Your own numbers, not a medical test. The trend over weeks matters more than one sit.</p>
      </Card>}
      {s.counting && <Card title="Breath counting"><p>{s.counting.rounds} rounds of 9 · lost count {s.counting.resets_per_10} times per 10 minutes on average</p>
        <p className="d-note">Recent sits: {s.counting.trend.join(" · ")}</p></Card>}
      {s.eyes && <Card title="Eyes check"><p>Eyes closed {s.eyes.closed_pct}% on average · {s.eyes.nods} nods per sit ({s.eyes.n} sits)</p></Card>}
      <Card title="Recent sits">
        {sits.length === 0 ? <p className="d-note">No sits yet. Start one on the phone: More → Meditation timer.</p> : sits.map(x =>
          <div key={x.id} style={{ display: "flex", gap: 10, alignItems: "center", borderBottom: "1px solid var(--d-line)", padding: "8px 0" }}>
            <span style={{ flex: 1 }}><b>{PRACTICE[x.practice] ?? x.practice}</b> · {x.minutes} min{x.completed ? "" : " (ended early)"}
              <span className="d-note" style={{ marginLeft: 8 }}>{when(x.started_at)}{x.mood_before && x.mood_after ? ` · ${FACES[x.mood_before]}→${FACES[x.mood_after]}` : ""}
                {x.hr_before && x.hr_after ? ` · ❤️ ${x.hr_before}→${x.hr_after}` : ""}{x.eyes_closed_pct !== null ? ` · 👁 ${x.eyes_closed_pct}%` : ""}</span></span>
            <button className="text-button" onClick={() => remove(x)} aria-label="Delete this sit">✕</button>
          </div>)}
      </Card>
      <Card title="Eye & body checks (measured on the phone)">
        <div className="d-row" style={{ gap: 16, flexWrap: "wrap" }}>
          {item("👁 Blink rate", checks?.blink, "a min")}
          {item("📏 Screen distance", checks?.distance, "cm")}
          {item("❤️ Finger pulse", checks?.pulse, "bpm")}
        </div>
        <p className="d-note">Camera frames never leave the phone; only these numbers are saved. Guides, not medical tests.</p>
      </Card>
    </>}
  </div>;
}

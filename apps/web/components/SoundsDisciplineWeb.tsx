"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest as call, postJson, type JsonRecord as Row, errorText as errText } from "@/lib/api";
import { Bars, Card, Meter } from "./Charts";

type Cat = "sleep" | "positive" | "energy" | "si_affirm";
const TINT: Record<Cat, string> = { sleep: "#b48cff", positive: "#ffc845", energy: "#ff7a45", si_affirm: "#4fd1c5" };

/** Today's sounds: a new pick a day for sleep, positive and energy music and Sinhala affirmations. Opens on YouTube. */
export function TodaySoundsWeb({ token, initial }: { token: string; initial?: Cat }) {
  const [v, setV] = useState<Row | null>(null); const [cat, setCat] = useState<Cat | null>(initial || null); const [idx, setIdx] = useState(0);
  const [err, setErr] = useState("");
  const load = useCallback(() => { call<Row>("/music/today", token).then(r => { setV(r); setCat(c => c || (r.order as Cat[])[0]); }).catch(e => setErr(errText(e))); }, [token]);
  useEffect(() => { load(); }, [load]);
  if (!v || !cat) return err ? <p className="d-note">{err}</p> : null;
  const cats = v.categories as Record<Cat, Row>; const c = cats[cat];
  const list: Row[] = [c.today, ...(c.more as Row[]), ...(c.fresh as Row[])].filter(Boolean);
  const cur = list[idx % Math.max(1, list.length)];
  const like = (x: Row) => void call("/music/favourites", token, postJson({ id: x.id, title: x.title, channel: x.channel, cat })).then(load).catch(e => setErr(errText(e)));
  const hide = (x: Row) => void call(`/music/hidden/${x.id}`, token, { method: "POST" }).then(() => { setIdx(0); load(); }).catch(e => setErr(errText(e)));
  return <Card kicker={`🎵 Today's sounds · ${String(v.day).slice(5)}`} title={`${c.icon} ${c.label}`}>
    <div className="d-chips">{(v.order as Cat[]).map(k => <button key={k} className={`d-chip ${k === cat ? "on" : ""}`} onClick={() => { setCat(k); setIdx(0); }}>{cats[k].icon} {cats[k].label}</button>)}</div>
    {cur && <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 320px) 1fr", gap: 14, alignItems: "start", marginTop: 10 }} className="sounds-grid">
      <a href={String(cur.url)} target="_blank" rel="noopener noreferrer" aria-label={`Play ${cur.title} on YouTube`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={String(cur.thumb)} alt="" style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 12, border: `2px solid ${TINT[cat]}` }}/>
      </a>
      <div>
        <p style={{ fontWeight: 800, fontSize: 17, margin: "0 0 4px" }}>{cur.title}</p>
        <p className="d-note">{cur.channel}{cur.length ? ` · ${cur.length}` : ""}{cur.fresh ? " · new this week" : idx === 0 ? " · today's pick" : ""} · {c.when}</p>
        <div className="d-row" style={{ flexWrap: "wrap" }}>
          <a className="d-btn" href={String(cur.url)} target="_blank" rel="noopener noreferrer">▶ Play on YouTube</a>
          <button className="d-btn ghost" onClick={() => setIdx(i => (i + 1) % list.length)}>↻ Another</button>
          <button className="d-btn ghost" onClick={() => like(cur)}>♥ Keep</button>
          <button className="text-button" onClick={() => hide(cur)}>Not for me</button>
        </div>
      </div>
    </div>}
    {(cat === "si_affirm" || cat === "positive") && <div style={{ marginTop: 12, padding: 12, borderRadius: 12, background: "var(--d-panel2, rgba(127,127,127,.12))" }}>
      <p className="d-note">Today&apos;s affirmation · say it aloud 3 times</p>
      <p style={{ fontSize: 20, fontWeight: 800, margin: "4px 0" }}>{v.affirmation.si}</p><p className="d-note">{v.affirmation.en}</p></div>}
    {(c.fresh as Row[]).length > 0 && <><p className="d-note" style={{ marginTop: 12 }}>New this week</p>
      <ul className="d-list">{(c.fresh as Row[]).slice(0, 4).map(x => <li key={x.id}><a href={String(x.url)} target="_blank" rel="noopener noreferrer">{x.title}</a> <span className="d-note">· {x.channel}</span></li>)}</ul></>}
    {(v.favourites as Row[]).length > 0 && <><p className="d-note" style={{ marginTop: 12 }}>♥ Your favourites</p>
      <ul className="d-list">{(v.favourites as Row[]).slice(0, 8).map(x => <li key={x.id}><a href={String(x.url)} target="_blank" rel="noopener noreferrer">{x.title}</a>{" "}
        <button className="text-button" onClick={() => void call(`/music/favourites/${x.id}`, token, { method: "DELETE" }).then(load).catch(e => setErr(errText(e)))}>remove</button></li>)}</ul></>}
    {err && <p className="d-note">{err}</p>}
    <p className="d-note">{v.about}{v.hidden_count ? ` Hidden: ${v.hidden_count}.` : ""}</p>
  </Card>;
}

/** Wind-down on the web: tonight's plan, sleep music, a Sinhala sleep affirmation and tomorrow's first task (Shield mode is on the phone). */
export function WindDownWeb({ token }: { token: string }) {
  const [v, setV] = useState<Row | null>(null); const [err, setErr] = useState("");
  const load = useCallback(() => { call<Row>("/winddown", token).then(setV).catch(e => setErr(errText(e))); }, [token]);
  useEffect(() => { load(); }, [load]);
  if (!v) return err ? <p className="d-note">{err}</p> : null;
  const pick = (id: string | null) => void call("/winddown/first", token, { method: "PUT", body: JSON.stringify({ task_id: id }) }).then(load).catch(e => setErr(errText(e)));
  const music = v.tonight.music as Row | null; const aff = v.tonight.affirmation as Row | null;
  return <Card kicker={`🌙 Wind-down · ${v.in_window ? "now" : `starts ${v.start}`}`} title={`${v.start} wind down · ${v.bedtime} bed · ${v.wake} up`}>
    <p className="d-note">Bedtime from {v.bed_from}. Turn on Wind-down mode on the phone (Sleep screen) to pause distracting apps until wake-up.</p>
    <div className="d-row" style={{ flexWrap: "wrap" }}>
      {music && <a className="d-btn" href={String(music.url)} target="_blank" rel="noopener noreferrer">▶ {music.title}</a>}
      {aff && <a className="d-btn ghost" href={String(aff.url)} target="_blank" rel="noopener noreferrer">🪷 {aff.title}</a>}
    </div>
    <p style={{ fontSize: 18, fontWeight: 800, margin: "10px 0 2px" }}>{v.tonight.text.si}</p><p className="d-note">{v.tonight.text.en}</p>
    <p className="d-note" style={{ marginTop: 10 }}>Tomorrow&apos;s first task (shown first on the phone&apos;s alarm screen)</p>
    {v.first ? <p>🎯 <b>{v.first.title}</b> <button className="text-button" onClick={() => pick(null)}>change</button></p>
      : <div className="d-chips">{(v.tasks as Row[]).map(t => <button key={t.id} className="d-chip" onClick={() => pick(String(t.id))}>{t.due ? `${t.due} ` : ""}{t.title}</button>)}
        {!(v.tasks as Row[]).length && <span className="d-note">No tasks for tomorrow yet.</span>}</div>}
    <ul className="d-list">{(v.steps as string[]).map(s => <li key={s}>{s}</li>)}</ul>
    {err && <p className="d-note">{err}</p>}
  </Card>;
}

const RISK: Record<string, string> = { low: "var(--d-green)", medium: "var(--d-amber, #f5a623)", high: "var(--d-red, #ff5a5a)" };
const DISC = "#8f7bff";
const CAL: Record<string, string> = { clean: DISC, won: "var(--d-green)", reset: "var(--d-red, #ff5a5a)", before: "rgba(127,127,127,.25)" };

/** Self-control Pro on the web: rank, risk today, the 90-day programme and mission, calendar, patterns, if-then plans, SOS. */
export function DisciplinePro({ token, g, triggers, onChange }: { token: string; g: Row; triggers: Record<string, string>; onChange: (g: Row) => void }) {
  const [plans, setPlans] = useState<Record<string, string>>({ ...(g.plans as Record<string, string>) });
  const [sos, setSos] = useState<{ t: number; id: string } | null>(null); const [err, setErr] = useState("");
  useEffect(() => { setPlans({ ...(g.plans as Record<string, string>) }); }, [g.id, g.plans]);
  useEffect(() => { if (!sos || sos.t >= 90) return; const t = setTimeout(() => setSos(s => s && { ...s, t: s.t + 1 }), 1000); return () => clearTimeout(t); }, [sos]);
  const rk = g.rank as Row; const r = g.risk as Row; const p = g.phase as Row; const m = g.mission as Row; const pt = g.patterns as Row;
  const mission = (done: boolean) => void call<Row>(`/discipline/goals/${g.id}/mission`, token, postJson({ done })).then(onChange).catch(e => setErr(errText(e)));
  const savePlans = () => void call<Row>(`/discipline/goals/${g.id}/plans`, token, { method: "PUT", body: JSON.stringify({ plans }) }).then(onChange).catch(e => setErr(errText(e)));
  const startSos = () => void call<Row>(`/discipline/goals/${g.id}/checkin`, token, postJson({ kind: "urge", note: "SOS" }))
    .then(x => { setSos({ t: 0, id: String((x.goal.recent as Row[])[0]?.id || "") }); onChange(x.goal); }).catch(e => setErr(errText(e)));
  const endSos = (stayed: boolean) => { if (!sos) return;
    void call<Row>(`/discipline/events/${sos.id}`, token, { method: "PATCH", body: JSON.stringify({ stayed, action: "SOS" }) })
      .then(() => call<Row>("/discipline", token)).then(d => { const x = (d.goals as Row[]).find(y => y.id === g.id); if (x) onChange(x); setSos(null); }).catch(e => setErr(errText(e))); };
  const sosText = !sos ? "" : sos.t < 15 ? "Stop. Hands off. Say: \"This is an urge. It will pass.\"" : sos.t < 45 ? "Breathe: in for 4, out for 6. Slowly."
    : sos.t < 70 ? `Your why: ${g.reasons || "the person you're becoming"}` : `Now change what you're doing: ${Object.values(plans)[0] || (g.replacements as string[]).slice(0, 2).join(" or ")}`;
  const weeks: Row[][] = []; const cal = g.calendar as Row[]; for (let i = 0; i < cal.length; i += 7) weeks.push(cal.slice(i, i + 7));
  return <>
    {err && <p className="d-note">{err}</p>}
    <Card kicker="SOS" title={sos ? (sos.t >= 90 ? "You made it to 90 seconds. How is it now?" : `${90 - sos.t} s`) : "Urge right now?"}>
      {!sos ? <><p>90 seconds of urge surfing: breathe, remember your why, then change what you&apos;re doing.</p>
        <button className="d-btn" style={{ background: "var(--d-red, #ff5a5a)" }} onClick={startSos}>🆘 Start SOS</button></>
        : <><p style={{ fontSize: 18, fontWeight: 800 }}>{sosText}</p>
          {sos.t >= 90 && <div className="d-row"><button className="d-btn" onClick={() => endSos(true)}>It passed ✓</button><button className="text-button" onClick={() => endSos(false)}>I slipped</button></div>}
          <p className="d-note">Lock apps from the phone: Self-control → SOS → 🔒.</p></>}
    </Card>
    <div className="d-grid-2">
      <Card kicker={`📡 Risk today · ${r.level}`} title={`${r.score}/100`}>
        <Meter value={Number(r.score)} color={RISK[r.level]}/>
        {(r.reasons as string[]).map(x => <p key={x}>• {x}</p>)}
        <p className="d-note">Tricky time: {r.peak.label}{r.peak.from_data ? " (from your check-ins)" : " (late night, until your check-ins show yours)"}</p>
      </Card>
      <Card kicker={`${rk.icon} Rank · ${g.xp} XP`} title={rk.name}>
        <p>{rk.next ? `${rk.days_to_next} more day${rk.days_to_next === 1 ? "" : "s"} to ${rk.next_icon} ${rk.next}` : "Top rank reached 🏆"}</p>
        <p className="d-note">This week: {(g.week as Row).clean_days}/7 good days · {(g.week as Row).handled}/{(g.week as Row).urges} tough moments handled</p>
      </Card>
    </div>
    <Card kicker={`🗺 90-day programme · ${p.name}${p.of ? ` · day ${p.day} of ${p.of}` : ""}`} title={m.text}>
      <p className="d-note">{p.about} · missions done: {m.total}</p>
      {m.done ? <p>✓ Done today <button className="text-button" onClick={() => mission(false)}>undo</button></p> : <button className="d-btn" onClick={() => mission(true)}>✓ Mission done</button>}
      <p style={{ marginTop: 10 }}>💡 {g.lesson}</p>
    </Card>
    <div className="d-grid-2">
      <Card kicker="📅 Last 12 weeks" title="Your calendar">
        <div style={{ display: "flex", gap: 4 }}>{weeks.map((w, i) => <div key={i} style={{ flex: 1, display: "grid", gap: 4 }}>
          {w.map(d => <span key={String(d.date)} title={`${d.date}: ${d.s}`} style={{ aspectRatio: "1", borderRadius: 4, background: CAL[d.s] }}/>)}</div>)}</div>
        <p className="d-note">Purple good day · green urge beaten · red reset · oldest on the left</p>
      </Card>
      <Card kicker="🧭 Your patterns" title={pt.events_60d ? `Tricky time ${pt.peak.label}` : "Not enough check-ins yet"}>
        {pt.events_60d ? <><Bars height={90} data={(pt.hours as number[]).map((v, h) => ({ label: h % 3 === 0 ? String(h) : "", value: v, color: h >= pt.peak.start && h < pt.peak.start + 2 ? "var(--d-red, #ff5a5a)" : DISC }))} format={n => String(n)}/>
          {pt.top_day && <p>Toughest day: {pt.top_day}</p>}{pt.sleep_link && <p>😴 {pt.sleep_link}</p>}</>
          : <p className="d-note">Check in when an urge comes; your tricky hours and days appear here.</p>}
      </Card>
    </div>
    <Card kicker="🧩 If-then plans" title="Decide now, not in the moment">
      <div className="d-grid-2">{Object.entries(triggers).map(([k, l]) => <label key={k} style={{ display: "grid", gap: 4 }}><span className="d-note">If {l.toLowerCase()} → then I…</span>
        <input className="d-input" maxLength={68} value={plans[k] || ""} placeholder="e.g. put the phone outside and read" onChange={e => setPlans(x => ({ ...x, [k]: e.target.value }))}/></label>)}</div>
      <button className="d-btn" onClick={savePlans}>Save plans</button>
    </Card>
  </>;
}

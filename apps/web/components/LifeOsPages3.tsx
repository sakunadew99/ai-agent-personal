"use client";
/* Brain gym (free games, BrainGymmer games, body / memory / focus exercise sets with guided routines, YouTube videos and
   scored drills), Watch (YouTube channel feeds) and LinkedIn quick searches. */
import { useCallback, useEffect, useState } from "react";
import { apiRequest as call, postJson, type JsonRecord as Row, errorText as errText } from "@/lib/api";
import { Card, Hero, Ring, SERIES, WeekDots } from "./Charts";

const SKILL_COLOR: Record<string, string> = { Memory: "var(--d-amber)", Concentration: "var(--d-blue)", Logic: "var(--d-red)", Speed: "var(--d-green)", Perception: "var(--d-violet)" };

export function BrainGymPage({ token }: { token: string }) {
  const [v, setV] = useState<Row | null>(null);
  const [note, setNote] = useState("");
  const load = useCallback(() => { call<Row>("/brain", token).then(setV).catch(e => setNote(errText(e))); }, [token]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <div className="d-empty">Warming up…</div>;
  const played = () => call<Row>("/brain/played", token, postJson({})).then(x => { setV(x); setNote("🧠 Workout logged: streak and points updated."); }).catch(e => setNote(errText(e)));
  return <div className="d-dash">
    <section className="d-hero" style={{ background: "radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--d-blue) 30%, transparent), transparent 55%), radial-gradient(90% 120% at 0% 100%, color-mix(in srgb, var(--d-violet) 24%, transparent), transparent 60%), var(--d-card)" }}>
      <div className="d-hero-main">
        <div style={{ display: "grid", gap: 8, flex: 1, minWidth: 260 }}>
          <p className="d-kicker" style={{ color: "var(--d-blue)" }}>Brain gym</p>
          <h2 style={{ margin: 0 }}>Train your <span style={{ color: "var(--d-blue)" }}>brain</span></h2>
          <p className="d-sub">10 minutes a day: one game for each skill (memory, concentration, logic, speed, perception), free memory games, and body, memory and focus exercises.</p>
          <WeekDots today={(new Date().getDay() + 6) % 7} rows={[{ label: "Played", done: v.week }]}/>
          <div className="d-row">{v.played_today ? <span className="d-tag green">✓ workout done today</span> : <button className="d-btn" onClick={() => void played()}>✓ I played today</button>}{note && <span className="d-note">{note}</span>}</div>
        </div>
        <div className="d-row" style={{ gap: 18 }}>
          <Ring value={Math.min(100, (v.streak / 14) * 100)} size={120} color="var(--d-blue)" label={`${v.streak}🔥`} sub="day streak"/>
          <Ring value={Math.min(100, (v.days_30 / 30) * 100)} size={120} color="var(--d-violet)" label={`${v.days_30}`} sub="days / 30"/>
        </div>
      </div>
    </section>
    {!!(v.free_sites as Row[] | undefined)?.length && <Card kicker="🆓 Free games · no account, no pro version" title="Free memory games">
      <div style={{ display: "grid", gap: 10 }}>{(v.free_sites as Row[]).map(f => <a key={f.url} href={f.url} target="_blank" rel="noreferrer"
        style={{ textDecoration: "none", borderRadius: 18, padding: 16, border: "1px solid var(--d-green)", background: "color-mix(in srgb, var(--d-green) 10%, var(--d-card2))", display: "flex", gap: 12, alignItems: "center" }}>
        <span style={{ fontSize: 30 }}>{f.icon}</span><span style={{ display: "grid", gap: 4, flex: 1 }}><b style={{ color: "var(--d-text)" }}>{f.name}</b><small style={{ color: "var(--d-muted)" }}>{f.note}</small></span>
        <span style={{ color: "var(--d-green)", fontWeight: 800 }}>Play ▶</span></a>)}</div>
    </Card>}
    <Card kicker="Today's workout" title="One game per skill">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(170px, 1fr))", gap: 12 }}>{(v.workout as Row[]).map((g, i) => <a key={g.slug} href={g.url} target="_blank" rel="noreferrer"
        style={{ textDecoration: "none", borderRadius: 18, padding: 16, border: `1px solid ${SKILL_COLOR[g.skill]}`, background: `color-mix(in srgb, ${SKILL_COLOR[g.skill]} 12%, var(--d-card2))`, display: "grid", gap: 6 }}>
        <span style={{ fontSize: 30 }}>{g.icon}</span><b style={{ color: "var(--d-text)", fontSize: 16 }}>{i + 1}. {g.name}</b><small style={{ color: "var(--d-muted)" }}>{g.skill}</small>
        <span style={{ color: SKILL_COLOR[g.skill], fontWeight: 800 }}>Play ▶</span></a>)}</div>
    </Card>
    {!!(v.sets as Row[] | undefined)?.length && <ExerciseSets sets={v.sets as Row[]} onDone={() => void played()}/>}
    <div className="d-programs">{(v.skills as Row[]).map(sk => <Card key={sk.skill} kicker={`${sk.icon} ${sk.skill} · ${(sk.games as Row[]).length} games`} title={sk.why}>
      <div className="d-chips">{(sk.games as Row[]).map(g => <a key={g.slug} className="d-chip" href={g.url} target="_blank" rel="noreferrer" style={{ borderColor: SKILL_COLOR[sk.skill], color: "var(--d-text)" }}>{g.name} ▶</a>)}</div>
    </Card>)}</div>
    <p className="d-note">{v.source}</p>
  </div>;
}

const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

const BEST = "sakuna.brainBest.";
const getBest = (k: string) => { try { const x = localStorage.getItem(BEST + k); return x ? Number(x) : null; } catch { return null; } };
const saveBest = (k: string, n: number) => { try { localStorage.setItem(BEST + k, String(n)); } catch { /* private window */ } };
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

/** Body, memory and focus sets: guided routine with a timer, every exercise's steps + a YouTube search, and scored drills. */
function ExerciseSets({ sets, onDone }: { sets: Row[]; onDone: () => void }) {
  const [key, setKey] = useState(String(sets[0]?.key || "body"));
  const set = sets.find(x => x.key === key) || sets[0];
  return <>
    <div className="d-row" role="tablist">{sets.map(x => <button key={x.key} role="tab" aria-selected={x.key === key}
      className={x.key === key ? "d-btn" : "d-btn ghost"} onClick={() => setKey(String(x.key))}>{x.icon} {x.title}</button>)}</div>
    {set && <ExerciseSet key={String(set.key)} set={set} onDone={onDone}/>}
  </>;
}

function ExerciseSet({ set, onDone }: { set: Row; onDone: () => void }) {
  const list = (set.exercises || []) as Row[];
  const routine = ((set.routine || []) as string[]).map(id => list.find(b => b.id === id)).filter(Boolean) as Row[];
  const [run, setRun] = useState<number | null>(null);
  const [left, setLeft] = useState(0);
  const [paused, setPaused] = useState(false);
  const [drill, setDrill] = useState<string | null>(null);
  useEffect(() => {
    if (run == null || paused) return;
    const t = setInterval(() => setLeft(x => x - 1), 1000);
    return () => clearInterval(t);
  }, [run, paused]);
  useEffect(() => {
    if (run == null || left > 0) return;
    if (run + 1 < routine.length) { setRun(run + 1); setLeft(Number(routine[run + 1].secs) || 30); }
    else { setRun(null); onDone(); }
  }, [left, run, routine, onDone]);
  const cur = run != null ? routine[run] : null;
  const drills = list.filter(x => x.drill);
  return <>
    {cur ? <Card kicker={`${set.icon} Guided ${set.title} routine · ${(run ?? 0) + 1} / ${routine.length}`} title={`${cur.icon} ${cur.name}`}>
      <div style={{ fontSize: 56, fontWeight: 900, color: "var(--d-green)" }}>{clock(left)}</div>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>{(cur.steps as string[]).map((st, i) => <li key={i}>{st}</li>)}</ol>
      <div className="d-row">
        <button className="d-btn ghost" onClick={() => setPaused(p => !p)}>{paused ? "▶ Resume" : "⏸ Pause"}</button>
        <button className="d-btn ghost" onClick={() => setLeft(0)}>Next ›</button>
        <a className="d-btn ghost" href={String(cur.video)} target="_blank" rel="noreferrer">▶ Watch how (YouTube)</a>
        <button className="d-btn ghost" onClick={() => setRun(null)}>Stop</button>
      </div>
    </Card> : routine.length > 0 && <Card kicker={`${set.icon} ${set.title} · ${Math.round(Number(set.routine_secs || 0) / 60)}-minute routine`} title={String(set.intro)}>
      <div className="d-chips">{routine.map(r => <span key={r.id} className="d-chip">{r.icon} {r.name}</span>)}</div>
      <div className="d-row"><button className="d-btn" onClick={() => { setPaused(false); setRun(0); setLeft(Number(routine[0]?.secs) || 30); }}>▶ Start the guided routine</button></div>
    </Card>}
    {drills.length > 0 && <Card kicker="🏁 Built-in drills · scored" title="Play right here">
      <div className="d-row">{drills.map(d => <button key={d.id} className={drill === d.drill ? "d-btn" : "d-btn ghost"} onClick={() => setDrill(drill === d.drill ? null : String(d.drill))}>
        {d.icon} {String(d.name).replace(/ \(.*\)$/, "")}</button>)}</div>
      {drill === "schulte" && <SchulteDrill onDone={onDone}/>}
      {drill === "stroop" && <StroopDrill onDone={onDone}/>}
      {drill === "chunk" && <ChunkDrill onDone={onDone}/>}
      {drill === "sighing" && <SighingDrill onDone={onDone}/>}
    </Card>}
    <Card kicker={`All ${set.title} exercises · ${list.length} guides + videos`} title="How to do each one">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>{list.map(b => <details key={b.id}
        style={{ borderRadius: 16, padding: 14, border: "1px solid var(--d-line)", background: "var(--d-card2)" }}>
        <summary style={{ cursor: "pointer", listStyle: "none", display: "grid", gap: 4 }}><b>{b.icon} {b.name}</b><small style={{ color: "var(--d-muted)" }}>{b.why}</small></summary>
        <ol style={{ margin: "10px 0", paddingLeft: 20, display: "grid", gap: 6 }}>{(b.steps as string[]).map((st, i) => <li key={i}>{st}</li>)}</ol>
        <div className="d-row">{!!b.drill && <button className="d-btn" onClick={() => setDrill(String(b.drill))}>▶ Play the drill</button>}
          <a className="d-btn ghost" href={String(b.video)} target="_blank" rel="noreferrer">▶ Watch on YouTube</a></div>
      </details>)}</div>
      <p className="d-note">{set.note}</p>
    </Card>
  </>;
}

function SchulteDrill({ onDone }: { onDone: () => void }) {
  const [grid, setGrid] = useState(() => shuffle(Array.from({ length: 25 }, (_, i) => i + 1)));
  const [next, setNext] = useState(1);
  const [start, setStart] = useState(0);
  const [time, setTime] = useState<number | null>(null);
  const [wrong, setWrong] = useState<number | null>(null);
  const [best, setBest] = useState<number | null>(() => getBest("schulte"));
  const reset = () => { setGrid(shuffle(Array.from({ length: 25 }, (_, i) => i + 1))); setNext(1); setStart(0); setTime(null); };
  const tap = (n: number) => {
    if (time != null) return;
    if (n !== next) { setWrong(n); setTimeout(() => setWrong(null), 300); return; }
    const t0 = start || Date.now();
    if (n === 1) setStart(t0);
    if (n === 25) {
      const secs = Math.round((Date.now() - t0) / 100) / 10;
      setTime(secs);
      if (best == null || secs < best) { setBest(secs); saveBest("schulte", secs); }
      onDone();
    }
    setNext(n + 1);
  };
  return <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
    <span className="d-note">{time != null ? `✓ ${time} s${best != null ? ` · best ${best} s` : ""}` : `Find ${next}${best != null ? ` · best ${best} s` : ""}`}</span>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6 }}>{grid.map(n => <button key={n} onClick={() => tap(n)}
      style={{ aspectRatio: "1", borderRadius: 10, fontSize: 22, fontWeight: 900, cursor: "pointer", border: "1px solid var(--d-line)",
        background: wrong === n ? "var(--d-red)" : n < next ? "color-mix(in srgb, var(--d-green) 18%, var(--d-card2))" : "var(--d-card2)",
        color: n < next ? "var(--d-green)" : "var(--d-text)" }}>{n}</button>)}</div>
    <button className="d-btn ghost" onClick={reset}>↻ New grid</button>
  </div>;
}

const INKS = [{ n: "RED", c: "#ff5a5f" }, { n: "BLUE", c: "#3d8bff" }, { n: "GREEN", c: "#2fbf71" }, { n: "YELLOW", c: "#f5c518" }];
function StroopDrill({ onDone }: { onDone: () => void }) {
  const make = () => { const w = INKS[Math.floor(Math.random() * 4)]; const others = INKS.filter(x => x.n !== w.n); return { word: w.n, ink: others[Math.floor(Math.random() * 3)] }; };
  const [round, setRound] = useState(0);
  const [q, setQ] = useState(make);
  const [shownAt, setShownAt] = useState(() => Date.now());
  const [right, setRight] = useState(0);
  const [ms, setMs] = useState(0);
  const [best, setBest] = useState<number | null>(() => getBest("stroop"));
  const done = round >= 20;
  const answer = (n: string) => {
    if (done) return;
    const ok = n === q.ink.n;
    const took = Date.now() - shownAt;
    setMs(x => x + took); if (ok) setRight(x => x + 1);
    if (round + 1 >= 20) {
      const avg = Math.round((ms + took) / 20);
      const score = (right + (ok ? 1 : 0)) * 100 - Math.round(avg / 10);
      if (best == null || score > best) { setBest(score); saveBest("stroop", score); }
      onDone();
    }
    setRound(x => x + 1); setQ(make()); setShownAt(Date.now());
  };
  const restart = () => { setRound(0); setRight(0); setMs(0); setQ(make()); setShownAt(Date.now()); };
  return <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
    {done ? <b>{`✓ ${right}/20 right · ${(ms / 20 / 1000).toFixed(2)} s each${best != null ? ` · best score ${best}` : ""}`}</b>
      : <><span className="d-note">{`Round ${round + 1} / 20 · click the INK colour`}</span>
        <div style={{ color: q.ink.c, fontSize: 52, fontWeight: 900, textAlign: "center", padding: "8px 0" }}>{q.word}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>{INKS.map(x => <button key={x.n} onClick={() => answer(x.n)}
          style={{ padding: "14px 0", borderRadius: 14, border: 0, background: x.c, color: "#0b0f0d", fontWeight: 900, cursor: "pointer" }}>{x.n}</button>)}</div></>}
    <button className="d-btn ghost" onClick={restart}>↻ Restart</button>
  </div>;
}

function ChunkDrill({ onDone }: { onDone: () => void }) {
  const [len, setLen] = useState(6);
  const [num, setNum] = useState("");
  const [phase, setPhase] = useState<"ready" | "show" | "type" | "result">("ready");
  const [typed, setTyped] = useState("");
  const [ok, setOk] = useState(false);
  const [best, setBest] = useState<number | null>(() => getBest("chunk"));
  const go = () => {
    const n = Array.from({ length: len }, () => Math.floor(Math.random() * 10)).join("");
    setNum(n); setTyped(""); setPhase("show");
    setTimeout(() => setPhase("type"), 1500 + len * 450);
  };
  const check = () => {
    const good = typed.replace(/\D/g, "") === num;
    setOk(good); setPhase("result");
    if (good) { if (best == null || len > best) { setBest(len); saveBest("chunk", len); } onDone(); setLen(l => Math.min(24, l + 2)); }
    else setLen(l => Math.max(4, l - 1));
  };
  const groups = (s: string) => s.match(/.{1,3}/g)?.join("  ") || s;
  return <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
    <span className="d-note">{`${len} digits${best != null ? ` · best ${best}` : ""}`}</span>
    {phase === "show" && <div style={{ fontSize: 34, fontWeight: 900, letterSpacing: 2, textAlign: "center" }}>{groups(num)}</div>}
    {phase === "type" && <form className="d-row" onSubmit={e => { e.preventDefault(); check(); }}>
      <input className="d-input" inputMode="numeric" autoFocus value={typed} onChange={e => setTyped(e.target.value)} placeholder="Type the number"/>
      <button className="d-btn" type="submit">Check</button></form>}
    {phase === "result" && <b style={{ color: ok ? "var(--d-green)" : "var(--d-amber)" }}>{ok ? `✓ Right! Next: ${len} digits` : `✗ It was ${groups(num)}. Next: ${len} digits`}</b>}
    {(phase === "ready" || phase === "result") && <button className="d-btn" onClick={go}>{phase === "ready" ? "▶ Show me a number" : "▶ Next number"}</button>}
  </div>;
}

const SIGH_PHASES = [{ label: "Breathe in (nose)", secs: 2, size: 0.8 }, { label: "A little more in", secs: 1, size: 1 }, { label: "Long, slow breath out (mouth)", secs: 6, size: 0.35 }];

/** 5 minutes of guided cyclic sighing (Balban et al. 2023): two inhales through the nose, one long exhale. */
function SighingDrill({ onDone }: { onDone: () => void }) {
  const [left, setLeft] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => { setLeft(x => x - 1); setTick(x => x + 1); if (left === 1) onDone(); }, 1000);
    return () => clearTimeout(t);
  }, [left, onDone]);
  // which phase this second falls in (cycle = 2 + 1 + 6 = 9 seconds)
  const at = tick % 9; const k = at < 2 ? 0 : at < 3 ? 1 : 2; const p = SIGH_PHASES[k];
  const running = left > 0;
  return <div style={{ display: "grid", gap: 10, justifyItems: "center", maxWidth: 420 }}>
    <div style={{ width: 200, height: 200, display: "grid", placeItems: "center", position: "relative" }}>
      <div style={{ position: "absolute", width: 200, height: 200, borderRadius: "50%", background: "color-mix(in srgb, var(--d-blue) 35%, transparent)",
        transform: `scale(${running ? p.size : 0.35})`, transition: `transform ${running ? p.secs : 0.3}s ease-in-out` }}/>
      <b style={{ position: "relative", textAlign: "center", padding: "0 20px" }}>{running ? p.label : "Ready"}</b>
    </div>
    <b style={{ fontSize: 22 }}>{running ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "5:00"}</b>
    {running ? <button className="d-btn ghost" onClick={() => setLeft(0)}>Stop</button> : <button className="d-btn" onClick={() => { setTick(0); setLeft(300); }}>▶ Start 5 minutes</button>}
    <span className="d-note">In through the nose, a second short sip of air, then a long slow breath out. Sit or lie down; stop if you feel dizzy.</span>
  </div>;
}

const CH_KEY = "sakuna.watchChannels";
export function WatchPage({ token }: { token: string }) {
  const [res, setRes] = useState<Row | null>(null);
  const [mine, setMine] = useState<Row[]>(() => { try { return JSON.parse(localStorage.getItem(CH_KEY) || "[]"); } catch { return []; } });
  const [shelf, setShelf] = useState("all");
  const [add, setAdd] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (list: Row[]) => {
    setBusy(true);
    try { setRes(await call<Row>(`/watch?channels=${encodeURIComponent(list.map(c => c.channel_id).join(","))}`, token)); } catch (e) { setNote(errText(e)); } finally { setBusy(false); }
  }, [token]);
  useEffect(() => { void load(mine); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const keep = (next: Row[]) => { setMine(next); try { localStorage.setItem(CH_KEY, JSON.stringify(next)); } catch { /* private window */ } void load(next); };
  async function addChannel() {
    try { const c = await call<Row>(`/watch/channel?q=${encodeURIComponent(add.trim())}`, token); keep([...mine.filter(x => x.channel_id !== c.channel_id), c].slice(0, 15)); setAdd(""); setNote(`Added ${c.name}`); }
    catch (e) { setNote(errText(e)); }
  }
  const later = (v: Row) => call("/tasks", token, postJson({ title: `Watch: ${v.title}`.slice(0, 200), category: "learning", priority: "low", duration_minutes: 20, notes: v.url })).then(() => setNote("Added to your tasks ✓")).catch(e => setNote(errText(e)));
  const shelves: Row[] = res?.shelves || [];
  const [playing, setPlaying] = useState<Row | null>(null);
  const play = (v: Row) => (e: React.MouseEvent) => { e.preventDefault(); setPlaying(v); };
  return <div className="d-dash">
    {playing && <div role="dialog" onClick={() => setPlaying(null)} style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,.8)", display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "min(1000px, 100%)", display: "grid", gap: 10 }}>
        <div className="d-row" style={{ justifyContent: "space-between" }}><b style={{ color: "#fff" }}>{playing.title}</b>
          <span className="d-row"><button className="d-btn ghost" style={{ color: "#fff" }} onClick={() => void later(playing)}>⏰ Later</button><button className="d-btn" onClick={() => setPlaying(null)}>✕ Close</button></span></div>
        <iframe title={playing.title} src={`https://www.youtube-nocookie.com/embed/${playing.id}?autoplay=1&rel=0`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
          style={{ width: "100%", aspectRatio: "16/9", border: 0, borderRadius: 16, background: "#000" }}/>
      </div></div>}
    <Hero kicker="Watch · worth your time" title="Learn, grow," accent="get inspired" sub="New videos from technology, AI and motivation channels, plus your own. Shorts are hidden; the must-watch picks are this week's most-viewed.">
      <div className="d-row" style={{ marginTop: 12 }}><input className="d-input" value={add} onChange={e => setAdd(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void addChannel(); }} placeholder="Add a channel: @handle or YouTube link"/>
        <button className="d-btn ghost" disabled={add.trim().length < 2} onClick={() => void addChannel()}>Add channel</button><button className="d-btn" disabled={busy} onClick={() => void load(mine)}>{busy ? "Loading…" : "↻ Refresh"}</button></div>
      {note && <p className="d-note" style={{ marginTop: 8 }}>{note}</p>}
    </Hero>
    {(res?.must_watch || []).length > 0 && <Card kicker="🔥 Must watch this week" title="">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14 }}>{(res!.must_watch as Row[]).map(v => <article key={v.id} style={{ display: "grid", gap: 6 }}>
        <a href={v.url} onClick={play(v)}><img src={v.thumb} alt="" style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: 16, background: "var(--d-card2)" }}/></a>
        <b style={{ color: "var(--d-text)" }}>{v.title}</b><small className="d-note">{v.channel} · {Number(v.views).toLocaleString()} views · {v.published}</small>
        <div className="d-row"><a className="d-btn" href={v.url} onClick={play(v)}>▶ Watch</a><button className="text-button" onClick={() => void later(v)}>⏰ Later</button></div></article>)}</div>
    </Card>}
    <div className="d-chips">{[{ key: "all", title: "All" }, ...shelves].map(s => <button key={s.key} className={`d-chip ${shelf === s.key ? "on" : ""}`} onClick={() => setShelf(s.key)}>{s.title}</button>)}</div>
    {(res?.errors || []).length > 0 && <p className="d-note">{(res!.errors as string[]).join(" ")}</p>}
    {shelves.filter(s => shelf === "all" || s.key === shelf).map((s, k) => <Card key={s.key} kicker={s.title} title="" action={<div className="d-chips">{(s.channels as Row[]).map(c => <a key={c.channel_id} className="d-chip" href={c.url} target="_blank" rel="noreferrer" style={{ borderColor: SERIES[k % SERIES.length], color: "var(--d-text)" }}>▶ {c.name}</a>)}</div>}>
      {(s.videos as Row[]).length ? <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>{(s.videos as Row[]).slice(0, 12).map(v => <article key={v.id} style={{ display: "grid", gap: 4 }}>
        <a href={v.url} onClick={play(v)}><img src={v.thumb} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: 12, background: "var(--d-card2)" }}/></a>
        <b style={{ color: "var(--d-text)", fontSize: 13.5 }}>{v.title}</b><small className="d-note">{v.channel} · {v.published}</small>
        <button className="text-button" style={{ justifySelf: "start" }} onClick={() => void later(v)}>⏰ Watch later</button></article>)}</div>
        : <p className="d-note">No new videos loaded right now. Open the channels above.</p>}
    </Card>)}
    {mine.length > 0 && <Card kicker="Your channels" title=""><div className="d-chips">{mine.map(c => <button key={c.channel_id} className="d-chip on" onClick={() => keep(mine.filter(x => x.channel_id !== c.channel_id))}>{c.name} ✕</button>)}</div></Card>}
    <p className="d-note">{res?.source}</p>
  </div>;
}

export function LinkedInLinks({ token, q }: { token: string; q: string }) {
  const [links, setLinks] = useState<Row[]>([]);
  useEffect(() => { if (q.trim().length >= 2) call<Row>(`/career/linkedin?q=${encodeURIComponent(q)}`, token).then(r => setLinks(r.links || [])).catch(() => setLinks([])); }, [token, q]);
  if (!links.length) return null;
  return <Card kicker="LinkedIn · newest first" title="New posts, hiring posts and today's jobs">
    <div className="d-chips">{links.map(l => <a key={l.name} className="d-chip" href={l.url} target="_blank" rel="noreferrer" style={{ borderColor: "#0a66c2", color: "var(--d-text)" }}>in · {l.name} ↗</a>)}</div>
    <p className="d-note">Opens LinkedIn already filtered to the newest posts and jobs for your keywords. LinkedIn doesn't allow other apps to read it, so Sakuna links instead of scraping.</p>
  </Card>;
}

export function NewsAndWatch({ token, news }: { token: string; news: React.ReactNode }) {
  const [tab, setTab] = useState<"news" | "watch">("news");
  return <div className="d-dash">
    <div className="d-chips"><button className={`d-chip ${tab === "news" ? "on" : ""}`} onClick={() => setTab("news")}>📰 News</button><button className={`d-chip ${tab === "watch" ? "on" : ""}`} onClick={() => setTab("watch")}>▶ Watch</button></div>
    {tab === "news" ? news : <WatchPage token={token}/>}
  </div>;
}


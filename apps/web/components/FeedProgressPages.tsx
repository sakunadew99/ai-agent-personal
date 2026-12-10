"use client";
/* Website parity with the phone: Feed hub (for you, Sinhala videos + news, podcasts, saved + quiz me), My progress
   (areas, balance, week, HQ, mood patterns, weekly experiment), money tools (can I afford it, CSV, save more on payday)
   and a small recent-records list with delete. Every call goes through lib/api (relative base, your own token). */
import { useCallback, useEffect, useState } from "react";
import { apiRequest as call, postJson, errorText as errText, type JsonRecord as Row } from "@/lib/api";
import { Card, Hero, Meter, Ring } from "./Charts";
import { isoDay } from "@/lib/dates";

const hours = (m: unknown) => (m == null ? "—" : `${(Number(m) / 60).toFixed(1)} h`);
const money = (v: unknown, cur = "LKR") => `${cur} ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const link = { color: "var(--d-text)", textDecoration: "none", fontWeight: 800 } as const;

// ------------------------------------------------------------------------------------------------ Feed hub

type FeedTab = "foryou" | "si" | "pods" | "saved";
const FEED_TABS: [FeedTab, string][] = [["foryou", "✨ For you"], ["si", "🇱🇰 සිංහල"], ["pods", "🎧 Podcasts"], ["saved", "🔖 Saved"]];

function FeedRow({ it, onSave, extra }: { it: Row; onSave?: (later: boolean) => void; extra?: React.ReactNode }) {
  return <div style={{ display: "grid", gap: 4, padding: "10px 0", borderTop: "1px solid var(--d-line)" }}>
    <a href={String(it.url)} target="_blank" rel="noreferrer" style={link}>{`${it.kind === "youtube" ? "▶" : it.kind === "podcast" ? "🎧" : "📰"} ${it.title}`}</a>
    <span className="d-note">{[it.channel || it.source || it.show, it.minutes ? `${it.minutes} min` : null, it.published ? String(it.published).slice(0, 10) : null].filter(Boolean).join(" · ")}</span>
    {!!(it.summary || it.excerpt || it.about) && <span style={{ color: "var(--d-muted)", fontSize: 14 }}>{String(it.summary || it.excerpt || it.about).slice(0, 220)}</span>}
    <div className="d-row">{onSave && <><button className="d-btn ghost" onClick={() => onSave(false)}>🔖 Save</button><button className="d-btn ghost" onClick={() => onSave(true)}>⏰ Later</button></>}{extra}</div>
  </div>;
}

export function FeedHubPage({ token }: { token: string }) {
  const [tab, setTab] = useState<FeedTab>("foryou");
  const [v, setV] = useState<Row | null>(null);
  const [note, setNote] = useState("");
  const [quiz, setQuiz] = useState<Row | null>(null);
  const path = { foryou: "/feed/today", si: "/feed/sinhala", pods: "/feed/podcasts", saved: "/feed/saved" }[tab];
  const load = useCallback(() => { setV(null); call<Row>(path, token).then(r => setV(Array.isArray(r) ? { saved: r } : r)).catch(e => setNote(errText(e))); }, [path, token]);
  useEffect(() => { load(); }, [load]);
  const save = (it: Row, later: boolean) => call<Row>("/feed/saved", token, postJson({ url: it.url, title: String(it.title || "").slice(0, 200),
    category: ["technology", "educational", "motivational", "psychology"].includes(it.category) ? it.category : null, later,
    item_id: it.id ? String(it.id).slice(0, 40) : null, channel_id: it.channel_id || null }))
    .then(r => setNote(later ? "⏰ Added to Watch later" : r.created === false ? "🔖 Already saved" : "🔖 Saved")).catch(e => setNote(errText(e)));
  const remove = (it: Row) => { if (window.confirm(`Remove “${it.title}”?`)) void call(`/feed/saved/${it.id}`, token, { method: "DELETE" }).then(load).catch(e => setNote(errText(e))); };
  return <div className="d-dash">
    <Hero kicker="Feed hub" title="Learn something today" sub="Videos, Sinhala news and talks, podcasts and what you saved. Opens in a new tab."/>
    <div className="d-chips">{FEED_TABS.map(([k, label]) => <button key={k} className={`d-chip${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{label}</button>)}</div>
    {note && <span className="d-note">{note}</span>}
    {!v ? <div className="d-empty">Loading…</div> : <>
      {tab === "foryou" && <Card kicker="For you" title="Today's picks">
        {[v.pick, ...((v.top || []) as Row[])].filter(Boolean).map((it: Row) => <FeedRow key={String(it.id || it.url)} it={it} onSave={l => void save(it, l)}/>)}
        {!!((v.sinhala_news || []) as Row[]).length && <p className="d-kicker" style={{ marginTop: 12 }}>🗞 BBC News සිංහල</p>}
        {((v.sinhala_news || []) as Row[]).map(it => <FeedRow key={String(it.id)} it={it} onSave={l => void save(it, l)}/>)}
      </Card>}
      {tab === "si" && <>
        {!!((v.articles || []) as Row[]).length && <Card kicker={`📰 සිංහල පුවත් · ${((v.article_sources || []) as string[]).join(", ")}`}>
          {(v.articles as Row[]).slice(0, 15).map(it => <FeedRow key={String(it.url)} it={it} onSave={l => void save(it, l)}/>)}</Card>}
        <Card kicker="🇱🇰 සිංහලෙන් ඉගෙන ගන්න" title="Sinhala learning videos">
          {((v.videos || []) as Row[]).slice(0, 20).map(it => <FeedRow key={String(it.id)} it={it} onSave={l => void save(it, l)}/>)}</Card>
      </>}
      {tab === "pods" && <Card kicker="🎧 Podcasts" title={((v.shows || []) as Row[]).map(s => s.name).join(" · ")}>
        {((v.episodes || []) as Row[]).map(e => <FeedRow key={String(e.audio)} it={{ ...e, url: e.audio }} onSave={l => void save({ url: e.page || e.audio, title: `🎧 ${e.title}` }, l)}/>)}
        <span className="d-note">{v.how}</span></Card>}
      {tab === "saved" && <Card kicker="🔖 Saved and watch later">
        {((v.saved || []) as Row[]).map(it => <FeedRow key={String(it.id)} it={{ ...it, published: it.created_at }}
          extra={<><button className="d-btn ghost" onClick={() => setQuiz(it)}>🧠 Quiz me</button><button className="d-btn ghost" onClick={() => remove(it)}>🗑 Remove</button>
            {it.later && <span className="d-tag amber">later</span>}</>}/>)}
        {!((v.saved || []) as Row[]).length && <div className="d-empty">Nothing saved yet.</div>}
      </Card>}
      {((v.errors || []) as string[]).map(x => <span key={x} className="d-note">{`⚠️ ${x}`}</span>)}
    </>}
    {quiz && <QuizPanel token={token} item={quiz} onClose={() => setQuiz(null)} onDone={m => { setQuiz(null); setNote(m); }}/>}
  </div>;
}

function QuizPanel({ token, item, onClose, onDone }: { token: string; item: Row; onClose: () => void; onDone: (m: string) => void }) {
  const [q, setQ] = useState<Row | null>(null);
  const [answers, setAnswers] = useState(["", "", ""]);
  const [err, setErr] = useState("");
  useEffect(() => { call<Row>(`/feed/saved/${item.id}/quiz`, token).then(setQ).catch(e => setErr(errText(e))); }, [item.id, token]);
  const qs = (q?.questions || []) as string[];
  const save = () => call<Row>(`/feed/saved/${item.id}/cards`, token, postJson({ answers: qs.map((question, i) => ({ question, answer: answers[i] || "" })) }))
    .then(r => onDone(r.created ? `🧠 ${r.created} card(s) added · first review tomorrow` : "These are already in your cards")).catch(e => setErr(errText(e)));
  return <Card kicker="🧠 Quiz me" title={String(item.title)} action={<button className="d-btn ghost" onClick={onClose}>Close</button>}>
    {!q ? <div className="d-empty">{err || "Writing questions…"}</div> : <div style={{ display: "grid", gap: 10 }}>
      <span className="d-note">{q.how}</span>
      {qs.map((x, i) => <label key={x} style={{ display: "grid", gap: 4 }}><b>{`${i + 1}. ${x}`}</b>
        <textarea className="d-input" rows={2} value={answers[i]} onChange={e => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} placeholder="From memory…"/></label>)}
      <div className="d-row"><a className="d-btn ghost" href={String(item.url)} target="_blank" rel="noreferrer">Open to check</a>
        <button className="d-btn" disabled={!answers.some(a => a.trim())} onClick={() => void save()}>Add as cards</button></div>
      {err && <span className="d-note">{err}</span>}
    </div>}
  </Card>;
}

// ------------------------------------------------------------------------------------------------ My progress

const TONE: Record<string, string> = { done: "green", on_track: "green", met: "green", behind: "amber", partial: "amber", zero: "red" };

export function MyProgressPage({ token }: { token: string }) {
  const [v, setV] = useState<Row | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { call<Row>("/progress/all", token).then(setV).catch(e => setErr(errText(e))); }, [token]);
  if (!v) return <div className="d-empty">{err || "Adding up your week…"}</div>;
  const c = v.compass as Row | null; const b = v.balance as Row | null; const r = v.review as Row | null; const hq = v.hq as Row | null;
  return <div className="d-dash">
    <Hero kicker="My progress · this week" title={c?.overall != null ? `${c.overall}%` : "—"} accent="of your weekly targets" sub={c?.message}
      right={r?.score != null ? <Ring value={Number(r.score)} size={120} label={String(r.score)} sub="week score"/> : undefined}/>
    <div className="d-grid-2">
      {c && <Card kicker="🧭 7 life areas">{(c.areas as Row[]).map(a => <div key={a.key} style={{ display: "grid", gap: 4, marginBottom: 8 }}>
        <Meter value={Math.min(100, Number(a.percent || 0))} label={`${a.icon} ${a.name}`} right={<span className={`d-tag ${TONE[a.status] || ""}`}>{a.percent != null ? `${a.percent}%` : "no data"}</span>}
          color={a.status === "behind" ? "var(--d-amber)" : "var(--d-green)"}/>
        {a.status === "behind" && <span className="d-note">{`→ ${a.suggestion}`}</span>}</div>)}</Card>}
      {b && <Card kicker={`☀️ Balance targets · ${b.met}/${b.total} met`}>{(b.areas as Row[]).map(a => <div key={a.name} className="d-row" style={{ justifyContent: "space-between" }}>
        <span><b>{a.name}</b> <span className="d-note">{`${Number(a.actual)} / ${Number(a.target)} ${a.unit || ""}`}</span></span>
        <span className="d-note">{`last weeks: ${(a.trend as number[]).map(n => Math.round(Number(n))).join(" → ")}`}</span></div>)}
        {(b.warnings as string[]).map(w => <span key={w} className="d-note">{`⚠️ ${w}`}</span>)}</Card>}
    </div>
    {r && <Card kicker="🗓 Last 7 days">
      <div className="d-row" style={{ gap: 18 }}><span>✅ <b>{r.tasks_done ?? 0}</b> tasks</span><span>⏱ <b>{hours(r.productive_minutes)}</b> productive</span>
        <span>😴 <b>{hours(r.sleep_avg_minutes)}</b> sleep</span><span>📱 <b>{hours(r.wasted_minutes)}</b> waste</span></div>
      <ul className="d-list">{(r.wins as string[]).map(w => <li key={w}>✓ {w}</li>)}{(r.fixes as string[]).map(f => <li key={f}>→ {f}</li>)}</ul>
      {!!r.one_change && <b style={{ color: "var(--d-green)" }}>{`One change: ${r.one_change}`}</b>}</Card>}
    {hq && <Card kicker="🏢 HQ numbers"><div className="d-row" style={{ flexWrap: "wrap", gap: 10 }}>{(hq.kpis as Row[]).map(k =>
      <span key={k.key} className={`d-tag ${k.good ? "green" : ""}`}>{`${k.icon} ${k.label}: ${k.value}`}</span>)}</div></Card>}
    <div className="d-grid-2"><MoodPatterns token={token}/><Experiment token={token}/></div>
  </div>;
}

export function MoodPatterns({ token }: { token: string }) {
  const [m, setM] = useState<Row | null>(null);
  useEffect(() => { call<Row>("/mood/patterns", token).then(setM).catch(() => setM(null)); }, [token]);
  if (!m) return null;
  const color = (x: number) => (x >= 4 ? "var(--d-green)" : x >= 3 ? "var(--d-yellow)" : x >= 2 ? "var(--d-amber)" : "var(--d-red)");
  return <Card kicker={`🙂 Mood patterns${m.average != null ? ` · ${m.average}/5 over ${m.days} days` : ""}`}>
    <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 44 }}>{(m.trend as Row[]).map(t =>
      <div key={String(t.date)} title={`${t.date}: ${t.mood ?? "—"}`} style={{ flex: 1, height: t.mood == null ? 3 : 8 + (Number(t.mood) - 1) * 9, borderRadius: 2, background: t.mood == null ? "var(--d-line)" : color(Number(t.mood)) }}/>)}</div>
    {!!m.support && <b style={{ color: "var(--d-amber)" }}>{m.support}</b>}
    {m.need ? <p className="d-sub">{m.need}</p> : <ul className="d-list">{[...(m.lifts as string[]), ...(m.lowers as string[])].map(x => <li key={x}>{x}</li>)}</ul>}
    {!!m.best_weekday && <span className="d-note">{`Best day: ${m.best_weekday} · hardest: ${m.low_weekday}`}</span>}
    <span className="d-note">{m.note}</span>
  </Card>;
}

export function Experiment({ token }: { token: string }) {
  const [v, setV] = useState<Row | null>(null);
  const [own, setOwn] = useState("");
  const [err, setErr] = useState("");
  const load = useCallback(() => { call<Row>("/experiment", token).then(setV).catch(e => setErr(errText(e))); }, [token]);
  useEffect(() => { load(); }, [load]);
  const run = (path: string, body: unknown) => call<Row>(path, token, postJson(body)).then(setV).catch(e => setErr(errText(e)));
  if (!v) return null;
  const a = v.active as Row | null;
  return <Card kicker={a ? `🧪 This week's experiment · day ${a.day}/7` : "🧪 Try one small experiment"}>
    {a ? <div style={{ display: "grid", gap: 8 }}>
      <b>{a.title}</b>
      <div className="d-row">{(a.week as Row[]).map((d, i) => <span key={String(d.date)} className={`d-tag ${d.done ? "green" : d.done === false ? "red" : ""}`}>{`D${i + 1}`}</span>)}</div>
      <span className="d-note">{`${a.done_days} of ${a.target_days} days done`}</span>
      {!a.over && <div className="d-row"><button className="d-btn" onClick={() => void run("/experiment/check", { done: true })}>{a.checked_today ? "✓ Done today" : "Did it today ✓"}</button>
        <button className="d-btn ghost" onClick={() => void run("/experiment/check", { done: false })}>Not today</button></div>}
      {(a.numbers as Row[]).map(n => <span key={n.key}>{`${n.label}: ${n.before}${n.unit} → ${n.during}${n.unit}`} <span className={`d-tag ${n.moved === "better" ? "green" : n.moved === "worse" ? "amber" : ""}`}>{n.moved}</span></span>)}
      {(a.over || a.day >= 7) && <div className="d-row"><button className="d-btn" onClick={() => void run("/experiment/finish", { verdict: "keep", make_habit: true })}>Keep (add as habit)</button>
        <button className="d-btn ghost" onClick={() => void run("/experiment/finish", { verdict: "tweak" })}>Tweak</button>
        <button className="d-btn ghost" onClick={() => void run("/experiment/finish", { verdict: "drop" })}>Drop</button></div>}
    </div> : <div style={{ display: "grid", gap: 8 }}>
      {(v.suggestions as Row[]).map(s => <button key={s.title} className="d-btn ghost" style={{ textAlign: "left" }} onClick={() => void run("/experiment", { title: s.title, why: s.why || null, target_days: 5 })}>
        {`${s.icon} ${s.title}`}{s.why ? ` — ${s.why}` : ""}</button>)}
      <form className="d-row" onSubmit={e => { e.preventDefault(); if (own.trim().length >= 3) { void run("/experiment", { title: own.trim(), target_days: 5 }); setOwn(""); } }}>
        <input className="d-input" value={own} onChange={e => setOwn(e.target.value)} placeholder="Or your own: e.g. No phone in the first hour"/><button className="d-btn" type="submit">Start</button></form>
    </div>}
    {err && <span className="d-note">{err}</span>}
    <span className="d-note">{v.note}</span>
  </Card>;
}

// ------------------------------------------------------------------------------------------------ money tools

/** "Can I afford it?", spending CSV and Save more on payday (a plan and a reminder; nothing moves money). */
export function MoneyTools({ token, currency }: { token: string; currency: string }) {
  const [price, setPrice] = useState("");
  const [afford, setAfford] = useState<Row | null>(null);
  const [sm, setSm] = useState<Row | null>(null);
  const [raisePct, setRaisePct] = useState(50);
  const [startPct, setStartPct] = useState(0);
  const [err, setErr] = useState("");
  const loadSm = useCallback(() => { call<Row>("/money/save-more", token).then(setSm).catch(() => setSm(null)); }, [token]);
  useEffect(() => { loadSm(); }, [loadSm]);
  const check = () => call<Row>(`/money/afford?price=${encodeURIComponent(price)}`, token).then(setAfford).catch(e => setErr(errText(e)));
  const csv = () => { const end = new Date(); const start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
    return call<Row>(`/finance/export.csv?start=${isoDay(start)}&end=${isoDay(end)}&as_json=true`, token).then(r => {
    const blob = new Blob([String(r.csv ?? "")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = String(r.filename || "sakuna-money.csv"); a.click(); URL.revokeObjectURL(a.href);
  }).catch(e => setErr(errText(e))); };
  const commit = () => call<Row>("/money/save-more", token, { method: "PUT", body: JSON.stringify({ raise_pct: raisePct, start_pct: startPct }) }).then(setSm).catch(e => setErr(errText(e)));
  const stop = () => { if (window.confirm("Stop the save-more commitment?")) void call("/money/save-more", token, { method: "DELETE" }).then(loadSm).catch(e => setErr(errText(e))); };
  return <div className="d-grid-2">
    <Card kicker="🧮 Can I afford it?">
      <form className="d-row" onSubmit={e => { e.preventDefault(); if (Number(price) > 0) void check(); }}>
        <input className="d-input" type="number" min="1" value={price} onChange={e => setPrice(e.target.value)} placeholder={`Price in ${currency}`}/><button className="d-btn" type="submit">Check</button></form>
      {afford && <p style={{ margin: 0, lineHeight: 1.5 }}>{String(afford.answer || "")}</p>}
      <button className="d-btn ghost" onClick={() => void csv()}>⬇ Download spending CSV</button>
      {err && <span className="d-note">{err}</span>}
    </Card>
    {sm && sm.has_salary && <Card kicker="💰 Save more on payday">
      {sm.committed ? <div style={{ display: "grid", gap: 6 }}>
        <b>{sm.message}</b>
        {(sm.parts as Row[]).map(p => <div key={p.label} className="d-row" style={{ justifyContent: "space-between" }}><span>{p.label}</span><b>{money(p.amount, sm.currency)}</b></div>)}
        {sm.rate_pct != null && <Meter value={Math.min(100, Number(sm.rate_pct) / 30 * 100)} label={`Saving ${sm.rate_pct}% of salary`} right="goal 30%"/>}
        <button className="d-btn ghost" onClick={stop}>Stop</button>
      </div> : <div style={{ display: "grid", gap: 8 }}>
        <span>When your pay goes up, part of the raise goes straight to savings.</span>
        <div className="d-chips">{[25, 50, 75, 100].map(x => <button key={x} className={`d-chip${raisePct === x ? " on" : ""}`} onClick={() => setRaisePct(x)}>{`${x}% of raises`}</button>)}</div>
        <div className="d-chips">{[0, 5, 10, 15, 20].map(x => <button key={x} className={`d-chip${startPct === x ? " on" : ""}`} onClick={() => setStartPct(x)}>{`${x}% of salary now`}</button>)}</div>
        <button className="d-btn" onClick={() => void commit()}>Commit</button>
      </div>}
      <span className="d-note">{sm.note}</span>
    </Card>}
  </div>;
}

// ------------------------------------------------------------------------------------------------ recent records with delete

/** Your latest records of one kind, each with Delete (asks first). */
export function RecentList({ token, title, path, label, del }: { token: string; title: string; path: string; label: (r: Row) => string; del: (r: Row) => string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => { call<Row[]>(path, token).then(r => setRows(Array.isArray(r) ? r : [])).catch(e => setErr(errText(e))); }, [path, token]);
  useEffect(() => { load(); }, [load]);
  const remove = (r: Row) => { if (window.confirm(`Delete “${label(r)}”? This can't be undone.`)) void call(del(r), token, { method: "DELETE" }).then(load).catch(e => setErr(errText(e))); };
  return <Card kicker={title}>
    {!rows ? <div className="d-empty">{err || "Loading…"}</div> : rows.slice(0, 15).map(r => <div key={String(r.id)} className="d-row" style={{ justifyContent: "space-between", borderTop: "1px solid var(--d-line)", padding: "6px 0" }}>
      <span>{label(r)}</span><button className="d-btn ghost" onClick={() => remove(r)}>🗑 Delete</button></div>)}
    {rows && !rows.length && <div className="d-empty">Nothing yet.</div>}
    {err && rows && <span className="d-note">{err}</span>}
  </Card>;
}

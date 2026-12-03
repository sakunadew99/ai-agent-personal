"use client";
/* Web versions of the phone's newer screens: Money pad (+ daily dashboard, bills, jars, report, CSV, bank import, coach),
   Life roadmap (reports + monitor), Guided routines (templates + step timer) and the Life coach. Same API as the app. */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest as call, patchJson, postJson, type JsonRecord as Row } from "@/lib/api";
import { Bars, Card, Donut } from "./Charts";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmt = (n: unknown, cur = "LKR") => `${cur} ${Math.round(Number(n || 0)).toLocaleString()}`;
const CATS: [string, string][] = [["food", "🍛"], ["transport", "🚌"], ["housing", "🏠"], ["shopping", "🛍️"], ["health", "💊"], ["education", "🎓"], ["subscriptions", "🔁"], ["business", "💼"], ["savings", "🐷"], ["other", "📦"]];
const SRC: [string, string][] = [["salary", "💼"], ["freelance", "💻"], ["business", "🏪"], ["other", "🎁"]];
const icon = (c: string) => [...CATS, ...SRC].find(x => x[0] === c)?.[1] || "•";

/** Safe calculator (no eval): + − × ÷ % and brackets; "1000+10%" = 1100. */
export function calc(expr: string): number | null {
  const s = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/,/g, "").replace(/\s+/g, "");
  if (!s || /[^0-9.+\-*/%()]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  function factor(): { v: number; pct: boolean } {
    if (peek() === "-") { i++; const f = factor(); return { v: -f.v, pct: f.pct }; }
    if (peek() === "+") { i++; return factor(); }
    let v: number;
    if (peek() === "(") { i++; v = expr0(); if (peek() !== ")") throw new Error("bracket"); i++; }
    else { const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i)); if (!m) throw new Error("number"); i += m[0].length; v = parseFloat(m[0]); }
    if (peek() === "%") { i++; return { v, pct: true }; }
    return { v, pct: false };
  }
  function term(): number {
    const first = factor(); let v = first.pct ? first.v / 100 : first.v;
    while (peek() === "*" || peek() === "/") { const op = s[i++]; const r = factor(); const rv = r.pct ? r.v / 100 : r.v; if (op === "/" && rv === 0) throw new Error("zero"); v = op === "*" ? v * rv : v / rv; }
    return v;
  }
  function expr0(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") { const op = s[i++]; const start = i; const r = factor(); let rv: number;
      if (r.pct && peek() !== "*" && peek() !== "/") rv = v * r.v / 100; else { i = start; rv = term(); } v = op === "+" ? v + rv : v - rv; }
    return v;
  }
  try { const v = expr0(); return i === s.length && Number.isFinite(v) ? Math.round(v * 100) / 100 : null; } catch { return null; }
}

// =========================================================================================== MONEY PAD (web)

export function MoneyPadPage({ token }: { token: string }) {
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [expr, setExpr] = useState(""); const [cat, setCat] = useState("food"); const [note, setNote] = useState(""); const [day, setDay] = useState(isoDay(new Date()));
  const [today, setToday] = useState<Row | null>(null); const [picks, setPicks] = useState<Row[]>([]); const [dash, setDash] = useState<Row | null>(null);
  const [dashDay, setDashDay] = useState(isoDay(new Date())); const [msg, setMsg] = useState(""); const [v, setV] = useState(0);
  const value = calc(expr);
  const load = useCallback(() => {
    call<Row>("/finance/today", token).then(setToday).catch(() => undefined);
    call<Row[]>("/finance/quick-picks", token).then(setPicks).catch(() => undefined);
    call<Row>(`/finance/day?day=${dashDay}`, token).then(setDash).catch(() => undefined);
  }, [token, dashDay]);
  useEffect(() => { load(); }, [load, v]);
  const cur = String(today?.currency || "LKR");
  const save = (amount: number, k: "expense" | "income", category: string, text: string) => {
    if (!(amount > 0)) { setMsg("Enter an amount above 0"); return; }
    const at = new Date(`${day}T${new Date().toTimeString().slice(0, 5)}:00`).toISOString();
    const body = k === "expense" ? { amount, currency: cur, category, scope: "personal", record_kind: "actual", spent_at: at, ...(text ? { notes: text } : {}) }
      : { amount, currency: cur, source: category, record_kind: "actual", received_at: at, ...(text ? { notes: text } : {}) };
    call(k === "expense" ? "/finance/expenses" : "/finance/income", token, postJson(body)).then(() => { setMsg(`✓ Saved ${k === "expense" ? "−" : "+"}${fmt(amount, cur)}`); setExpr(""); setNote(""); setV(x => x + 1); })
      .catch(e => setMsg(errText(e)));
  };
  const list = kind === "expense" ? CATS : SRC;
  const a = today?.allowance_day != null ? Number(today.allowance_day) : null;
  return <div className="d-dash">
    {msg && <p className="d-note">{msg}</p>}
    <div className="d-grid-2">
      <Card kicker="💸 Money pad" title={`${kind === "expense" ? "−" : "+"}${cur} ${(value ?? 0).toLocaleString()}`}>
        <div className="d-chips">{(["expense", "income"] as const).map(k => <button key={k} className={`d-chip ${kind === k ? "on" : ""}`} onClick={() => { setKind(k); setCat(k === "expense" ? "food" : "salary"); }}>{k === "expense" ? "💸 Spent" : "💰 Got"}</button>)}</div>
        <input className="d-input" value={expr} onChange={e => setExpr(e.target.value)} placeholder="Amount, e.g. 650+120" onKeyDown={e => { if (e.key === "Enter" && value) save(value, kind, cat, note.trim()); }}/>
        <div className="d-chips">{list.map(([k, ic]) => <button key={k} className={`d-chip ${cat === k ? "on" : ""}`} onClick={() => setCat(k)}>{ic} {k}</button>)}</div>
        <div className="d-row" style={{ gap: 8 }}><input className="d-input" type="date" value={day} max={isoDay(new Date())} onChange={e => setDay(e.target.value)}/>
          <input className="d-input" value={note} onChange={e => setNote(e.target.value)} placeholder="What for?"/></div>
        <button className="d-btn" disabled={!value} onClick={() => value && save(value, kind, cat, note.trim())}>Save</button>
        {picks.length > 0 && <><p className="d-note">⚡ Your usual (one click)</p><div className="d-chips">{picks.map(p => <button key={`${p.category}-${p.label}-${p.amount}`} className="d-chip"
          onClick={() => save(Number(p.amount), "expense", String(p.category), String(p.label || ""))}>{icon(String(p.category))} {p.label || p.category} {Number(p.amount).toLocaleString()}</button>)}</div></>}
      </Card>
      <Card kicker="Today" title={a != null ? `Left today: ${fmt(today?.left_today, cur)}` : `Spent today: ${fmt(today?.spent_today, cur)}`}>
        {a != null && <div style={{ height: 12, borderRadius: 6, background: "var(--d-line)" }}><div style={{ width: `${Math.min(100, Number(today?.spent_today || 0) / a * 100)}%`, height: 12, borderRadius: 6, background: Number(today?.spent_today) > a ? "var(--d-red)" : "var(--d-green)" }}/></div>}
        <p className="d-note">{a != null ? `Daily budget ${fmt(a, cur)} · this month left ${fmt(today?.month_left, cur)} · 🔥 ${today?.under_budget_streak || 0} days under budget` : "Set up your money plan in the app to get a daily budget."}</p>
        {today && <Bars data={(today.days as Row[]).map(d => ({ label: String(d.date).slice(8), value: Number(d.spent), color: a != null && Number(d.spent) > a ? "var(--d-red)" : "var(--d-green)", highlight: d.date === dashDay }))} height={90} goal={a ?? undefined}/>}
      </Card>
    </div>
    {dash && <Card kicker="📊 Daily dashboard" title={dash.is_today ? "Today" : new Date(`${dash.date}T12:00:00`).toDateString()} action={<input className="d-input" type="date" value={dashDay} max={isoDay(new Date())} onChange={e => setDashDay(e.target.value)}/>}>
      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <div><b style={{ fontSize: 26 }}>{fmt(dash.spent, cur)}</b><p className="d-note">{dash.allowance != null ? `of ${fmt(dash.allowance, cur)} · ${dash.count} items` : `${dash.count} items`}</p>
          <p className="d-note">{`vs yesterday ${Number(dash.vs_yesterday) >= 0 ? "+" : "−"}${fmt(Math.abs(Number(dash.vs_yesterday)), cur)} · usual ${fmt(dash.usual_same_weekday, cur)}`}</p>
          {(dash.insights as string[]).map((x, i) => <p key={i} className="d-note">• {x}</p>)}</div>
        <div>{(dash.by_category as Row[]).length > 0 ? <Donut parts={(dash.by_category as Row[]).map(c => ({ label: `${icon(String(c.category))} ${c.category}`, value: Number(c.amount) }))} format={n => fmt(n, cur)}/> : <p className="d-note">No spending.</p>}</div>
        <div><Bars data={(dash.by_hour as number[]).map((m, h) => ({ label: h % 6 === 0 ? String(h) : "", value: Number(m) }))} height={110} format={n => fmt(n, cur)}/></div>
      </div>
      {(dash.entries as Row[]).map(e => <div key={e.id} className="d-row" style={{ gap: 10, padding: "4px 0", borderTop: "1px solid var(--d-line)" }}>
        <span className="d-note" style={{ width: 48 }}>{e.time}</span><span>{icon(String(e.category))}</span><span style={{ flex: 1 }}>{e.note || e.category}</span>
        <b style={{ color: e.kind === "income" ? "var(--d-green)" : "var(--d-red)" }}>{e.kind === "income" ? "+" : "−"}{fmt(e.amount, cur)}</b></div>)}
    </Card>}
    <div className="d-grid-2"><BillsJars token={token} onChanged={() => setV(x => x + 1)}/><CoachAndReport token={token}/></div>
    <BankImport token={token} onChanged={() => setV(x => x + 1)}/>
  </div>;
}

function BillsJars({ token, onChanged }: { token: string; onChanged: () => void }) {
  const [b, setB] = useState<Row | null>(null); const [jars, setJars] = useState<Row[]>([]); const [name, setName] = useState(""); const [target, setTarget] = useState("");
  const load = useCallback(() => { call<Row>("/finance/bills", token).then(setB).catch(() => undefined);
    call<Row[]>("/goals", token).then(g => setJars((g as Row[]).filter(x => x.category === "jar" && x.status === "active"))).catch(() => undefined); }, [token]);
  useEffect(() => { load(); }, [load]);
  const cur = String(b?.currency || "LKR");
  return <Card kicker="🧾 Bills & 🫙 jars" title={b ? `${fmt(b.unpaid, cur)} to pay in ${b.month}` : "Bills"}>
    {(b?.bills as Row[] || []).map(x => <div key={x.name} className="d-row" style={{ gap: 8, opacity: x.paid ? 0.5 : 1 }}><span style={{ flex: 1 }}>{x.name} · {fmt(x.amount, cur)} · {x.paid ? "paid ✓" : `due ${x.due}`}</span>
      {!x.paid && <button className="d-chip" onClick={() => { if (confirm(`Log ${x.name} (${fmt(x.amount, cur)}) as paid today?`)) call("/finance/expenses", token, postJson({ amount: Number(x.amount), currency: cur, category: x.category, scope: "personal", record_kind: "actual", notes: x.name })).then(() => { load(); onChanged(); }); }}>Paid</button>}</div>)}
    <div className="d-row" style={{ gap: 12, flexWrap: "wrap", marginTop: 8 }}>{jars.map(j => { const pct = Math.min(100, Number(j.current_value || 0) / Math.max(1, Number(j.target_value || 1)) * 100);
      return <div key={j.id} style={{ textAlign: "center", cursor: "pointer" }} title="Click to add money" onClick={() => { const n = Number(prompt(`Add to ${j.title} (negative to take out)`) || 0); if (n) call(`/goals/${j.id}`, token, patchJson({ current_value: Math.max(0, Number(j.current_value || 0) + n) })).then(load); }}>
        <div style={{ width: 56, height: 72, border: "3px solid var(--d-blue)", borderRadius: 14, overflow: "hidden", display: "flex", alignItems: "flex-end", margin: "0 auto" }}><div style={{ width: "100%", height: `${pct}%`, background: pct >= 100 ? "var(--d-green)" : "var(--d-yellow)" }}/></div>
        <small>{j.title} · {Math.round(pct)}%</small></div>; })}</div>
    <div className="d-row" style={{ gap: 6, marginTop: 8 }}><input className="d-input" value={name} onChange={e => setName(e.target.value)} placeholder="New jar"/><input className="d-input" value={target} onChange={e => setTarget(e.target.value)} placeholder="Target"/>
      <button className="d-btn" disabled={!name.trim() || !Number(target)} onClick={() => call("/goals", token, postJson({ title: name.trim(), category: "jar", target_value: Number(target), current_value: 0, unit: "LKR", metric: "manual" })).then(() => { setName(""); setTarget(""); load(); })}>＋</button></div>
  </Card>;
}

function CoachAndReport({ token }: { token: string }) {
  const [c, setC] = useState<Row | null>(null); const [r, setR] = useState<Row | null>(null); const [period, setPeriod] = useState<"month" | "year">("month");
  useEffect(() => { call<Row>("/finance/coach", token).then(setC).catch(() => undefined); }, [token]);
  useEffect(() => { call<Row>(`/finance/report?period=${period}`, token).then(setR).catch(() => undefined); }, [token, period]);
  const download = () => r && call<Row>(`/finance/export?start=${r.start}&end=${r.end}`, token).then(x => {
    const url = URL.createObjectURL(new Blob([String(x.csv)], { type: "text/csv" })); const a = document.createElement("a"); a.href = url; a.download = String(x.filename); a.click(); URL.revokeObjectURL(url); });
  const cur = String(r?.currency || "LKR");
  return <Card kicker="🧠 Coach & 📈 report" title={r ? String(r.label) : "Report"} action={<div className="d-chips">{(["month", "year"] as const).map(p => <button key={p} className={`d-chip ${period === p ? "on" : ""}`} onClick={() => setPeriod(p)}>{p}</button>)}</div>}>
    {c && <>{(c.lines as string[]).map((l, i) => <p key={i} className="d-note">• {l}</p>)}<p><b>💡 {c.tip}</b></p></>}
    {r && <><p>Income {fmt(r.income, cur)} · spent {fmt(r.spent, cur)} · saved {fmt(r.saved, cur)}{r.savings_rate != null ? ` (${r.savings_rate}%)` : ""}</p>
      {period === "year" ? <Bars data={(r.months as Row[]).map(m => ({ label: String(m.label), value: Number(m.spent) }))} height={100}/> : <Bars data={(r.days as Row[]).map((d, i) => ({ label: i % 5 === 0 ? String(i + 1) : "", value: Number(d.spent) }))} height={100}/>}
      <button className="d-btn" onClick={download}>⬇ Download CSV</button> <button className="d-chip" onClick={() => window.print()}>🖨 Print / save as PDF</button></>}
  </Card>;
}

function BankImport({ token, onChanged }: { token: string; onChanged: () => void }) {
  const [pv, setPv] = useState<Row | null>(null); const [skip, setSkip] = useState<Set<number>>(new Set()); const [msg, setMsg] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const read = async (f: File) => { try { const text = await f.text(); const out = await call<Row>("/finance/import/preview", token, postJson({ text }));
    setPv(out); setSkip(new Set((out.rows as Row[]).filter(r => r.duplicate).map(r => Number(r.i)))); } catch (e) { setMsg(errText(e)); } };
  const confirmImport = () => { if (!pv) return; const rows = (pv.rows as Row[]).filter(r => !skip.has(Number(r.i)));
    call<Row>("/finance/import/confirm", token, postJson({ rows })).then(o => { setMsg(`Imported ${o.expense} spends and ${o.income} income`); setPv(null); onChanged(); }).catch(e => setMsg(errText(e))); };
  return <Card kicker="🏦 Bank statement import" title="CSV from your bank">
    {msg && <p className="d-note">{msg}</p>}
    {!pv ? <><input ref={file} type="file" accept=".csv,text/csv" onChange={e => { const f = e.target.files?.[0]; if (f) void read(f); }}/><p className="d-note">You check every row before anything is saved.</p></> : <>
      <p className="d-note">{pv.count} rows · {pv.duplicates} already in Sakuna (unticked)</p>
      <div style={{ maxHeight: 320, overflow: "auto" }}>{(pv.rows as Row[]).map(r => <label key={r.i} className="d-row" style={{ gap: 8, opacity: skip.has(Number(r.i)) ? 0.5 : 1 }}>
        <input type="checkbox" checked={!skip.has(Number(r.i))} onChange={() => setSkip(s => { const n = new Set(s); if (n.has(Number(r.i))) n.delete(Number(r.i)); else n.add(Number(r.i)); return n; })}/>
        <span>{icon(String(r.category))}</span><span style={{ flex: 1 }}>{r.date} · {r.description}</span><b>{r.kind === "income" ? "+" : "−"}{Math.round(Number(r.amount)).toLocaleString()}</b></label>)}</div>
      <button className="d-btn" onClick={confirmImport}>Import {(pv.rows as Row[]).length - skip.size} rows</button> <button className="d-chip" onClick={() => setPv(null)}>Cancel</button></>}
  </Card>;
}

// =========================================================================================== LIFE ROADMAP (web)

export function RoadmapPage({ token }: { token: string }) {
  const [v, setV] = useState<Row | null>(null); const [kind, setKind] = useState("weekly"); const [rep, setRep] = useState<Row | null>(null); const [chk, setChk] = useState<Row | null>(null); const [msg, setMsg] = useState("");
  const load = useCallback(() => { call<Row>("/roadmap", token).then(setV).catch(e => setMsg(errText(e))); }, [token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (v?.has_roadmap) call<Row>(`/roadmap/review/${kind}`, token).then(setRep).catch(() => undefined); }, [token, kind, v?.has_roadmap]);
  if (!v) return <div className="d-empty">Checking your roadmap…</div>;
  if (!v.has_roadmap) return <Card kicker="🧭 Life roadmap" title="Create your live roadmap"><p className="d-note">Steps for money, learning, earning, career and health, measured from your records.</p>
    <button className="d-btn" onClick={() => call<Row>("/roadmap/generate", token, postJson({})).then(setV).catch(e => setMsg(errText(e)))}>Create my roadmap</button>{msg && <p className="d-note">{msg}</p>}</Card>;
  const decide = (ok: boolean) => chk?.approval_id && call(`/approvals/${chk.approval_id}/${ok ? "approve" : "reject"}`, token, { method: "POST" }).then(() => { setChk(null); load(); });
  const patch = (id: string, body: Row) => call<Row>(`/roadmap/items/${id}`, token, patchJson(body)).then(setV);
  const STATE: Record<string, string> = { done: "var(--d-green)", on_track: "var(--d-blue)", behind: "var(--d-amber)", late: "var(--d-red)", dropped: "var(--d-muted)" };
  return <div className="d-dash">
    {msg && <p className="d-note">{msg}</p>}
    <div className="d-grid-2">
      <Card kicker={`🧭 Now: ${v.current_name}`} title="Today's focus">{(v.focus as string[]).map(f => <p key={f}>{f}</p>)}
        {(v.behind as Row[]).length > 0 && <p className="d-note">⚠️ Behind: {(v.behind as Row[]).map(r => r.title).join(" · ")}</p>}</Card>
      <Card kicker="🤖 Roadmap monitor" title="Check and suggest changes">
        {!chk ? <button className="d-btn" onClick={() => call<Row>("/roadmap/check", token, postJson({ ai: true })).then(setChk).catch(e => setMsg(errText(e)))}>Check my roadmap now</button> : <>
          <p>{chk.summary}</p>{(chk.changes as Row[]).map((c, i) => <p key={i} className="d-note">{c.op === "add" ? `➕ ${c.title}` : c.op === "move" ? `📆 new date ${c.target_date}` : c.op === "target" ? `🎯 new target ${c.target_value}` : "✕ drop"} · {c.why}</p>)}
          {chk.approval_id ? <><button className="d-btn" onClick={() => decide(true)}>Approve changes</button> <button className="d-chip" onClick={() => decide(false)}>Keep as is</button></> : <p className="d-note">No changes needed.</p>}</>}
      </Card>
    </div>
    <Card kicker="Reports" title={rep ? `${rep.score}% done or on track` : "…"} action={<div className="d-chips">{["daily", "weekly", "monthly", "yearly"].map(k => <button key={k} className={`d-chip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{k}</button>)}</div>}>
      {rep && <>{(rep.better as string[]).map(x => <p key={x} style={{ color: "var(--d-green)" }}>▲ {x}</p>)}{(rep.worse as string[]).map(x => <p key={x} style={{ color: "var(--d-red)" }}>▼ {x}</p>)}
        {(rep.done_in_period as string[]).length > 0 && <p>✓ Done: {(rep.done_in_period as string[]).join(" · ")}</p>}
        {(rep.history as Row[])?.length > 1 && <Bars data={[...(rep.history as Row[])].reverse().map(h => ({ label: String(h.period_start).slice(5), value: Number(h.score || 0) }))} height={90} format={n => `${n}%`}/>}</>}
    </Card>
    {(v.phases as Row[]).map(ph => <Card key={ph.phase} kicker={`${ph.current ? "▶ " : ""}${ph.name}`} title={`${ph.done}/${ph.total} · ${ph.pct}%`}>
      {(ph.items as Row[]).map(it => <div key={it.id} className="d-row" style={{ gap: 10, padding: "6px 0", borderTop: "1px solid var(--d-line)" }}>
        <span style={{ width: 10, height: 10, borderRadius: 5, background: STATE[it.state] }}/>
        <span style={{ flex: 1, textDecoration: it.state === "done" ? "line-through" : "none" }}>{it.title}{it.metric !== "manual" ? ` · ${it.current ?? "—"} → ${it.target ?? "—"}` : ""}{it.target_date ? ` · by ${it.target_date}` : ""}</span>
        {it.state !== "done" ? <button className="d-chip" onClick={() => patch(String(it.id), { status: "done" })}>✓</button> : <button className="d-chip" onClick={() => patch(String(it.id), { status: "todo" })}>↺</button>}
      </div>)}
    </Card>)}
  </div>;
}

// =========================================================================================== GUIDED ROUTINES (web)

export function GuidedRoutinesPage({ token }: { token: string }) {
  const [tpl, setTpl] = useState<Row[]>([]); const [routines, setRoutines] = useState<Row[]>([]); const [play, setPlay] = useState<Row | null>(null); const [msg, setMsg] = useState("");
  const load = useCallback(() => { call<Row[]>("/routines", token).then(setRoutines).catch(e => setMsg(errText(e))); call<Row[]>("/routines/templates", token).then(setTpl).catch(() => undefined); }, [token]);
  useEffect(() => { load(); }, [load]);
  return <div className="d-dash">
    {msg && <p className="d-note">{msg}</p>}
    {play && <GuidedPlayer token={token} r={play} onClose={() => setPlay(null)}/>}
    <Card kicker="＋ Guided routines" title="Add a ready-made one"><div className="d-chips">{tpl.map(t => <button key={t.key} className="d-chip"
      onClick={() => call(`/routines/templates/${t.key}`, token, postJson({})).then(() => { setMsg(`Added ${t.name}`); load(); })}>{t.icon} {t.name} · {t.minutes} min</button>)}</div></Card>
    <div className="d-grid-2">{routines.map(r => <Card key={r.id} kicker={`${r.icon} ${r.name}`} title={`${(r.steps as Row[]).length} steps${r.guided_minutes ? ` · about ${r.guided_minutes} min` : ""}`}
      action={<button className="d-btn" onClick={() => setPlay(r)}>▶ Play</button>}>
      {(r.steps as Row[]).map((s, k) => <p key={s.id} className="d-note">{k + 1}. {s.essential ? "★ " : ""}{s.title}{s.seconds ? ` · ${Math.round(Number(s.seconds) / 60 * 10) / 10} min` : ""}{s.step_type !== "check" ? ` · ${s.step_type}` : ""}</p>)}</Card>)}</div>
  </div>;
}

function GuidedPlayer({ token, r, onClose }: { token: string; r: Row; onClose: () => void }) {
  const steps = (r.steps as Row[]) || []; const [i, setI] = useState(0); const [start, setStart] = useState(Date.now()); const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  const s = steps[i]; const elapsed = (now - start) / 1000; const total = Number(s?.seconds || 0); const left = Math.max(0, total - elapsed);
  let zone = ""; if (s?.zones) { let acc = 0; for (const z of s.zones as Row[]) { acc += Number(z.seconds); if (elapsed < acc) { zone = String(z.label); break; } } }
  const next = () => { if (s) { const secs = Math.round(elapsed); if (secs >= 3) void call(`/routines/steps/${s.id}/time`, token, postJson({ seconds: Math.min(14400, secs) })).catch(() => undefined); }
    if (i + 1 >= steps.length) onClose(); else { setI(i + 1); setStart(Date.now()); } };
  if (!s) return null;
  return <Card kicker={`▶ ${r.icon} ${r.name} · ${i + 1}/${steps.length}`} title={String(s.title)} action={<button className="d-chip" onClick={onClose}>✕</button>}>
    {zone && <h2 style={{ color: "var(--d-blue)" }}>{zone.toUpperCase()}</h2>}
    {total > 0 && <h1 style={{ fontVariantNumeric: "tabular-nums" }}>{Math.floor(left / 60)}:{String(Math.ceil(left) % 60).padStart(2, "0")}</h1>}
    {(s.howto as string[] || []).map((h, k) => <p key={k} className="d-note">{k + 1}. {h}</p>)}
    <button className="d-btn" onClick={next}>Done ✓</button> <button className="d-chip" onClick={() => setStart(x => x - 30_000)}>Skip 30 s</button>
  </Card>;
}

// =========================================================================================== LIFE COACH (web)

export function LifeCoachPage({ token }: { token: string }) {
  const [title, setTitle] = useState(""); const [g, setG] = useState<Row | null>(null); const [problem, setProblem] = useState(""); const [method, setMethod] = useState("woop");
  const [t, setT] = useState<Row | null>(null); const [pats, setPats] = useState<Row[]>([]); const [day, setDay] = useState(isoDay(new Date())); const [js, setJs] = useState<Row | null>(null); const [msg, setMsg] = useState("");
  useEffect(() => { call<Row>("/lifecoach/patterns", token).then(x => setPats(x.patterns as Row[])).catch(() => undefined); }, [token]);
  useEffect(() => { call<Row>(`/lifecoach/journal/${day}`, token).then(setJs).catch(() => setJs(null)); }, [token, day]);
  return <div className="d-dash">
    {msg && <p className="d-note">{msg}</p>}
    <div className="d-grid-2">
      <Card kicker="✨ How to do this well" title="Any task or step">
        <input className="d-input" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Call the bank about the card fee"/>
        <button className="d-btn" disabled={title.trim().length < 2} onClick={() => call<Row>("/lifecoach/howto", token, postJson({ title: title.trim() })).then(setG).catch(e => setMsg(errText(e)))}>Show me</button>
        {g && <><p><b>⚡ 2-minute start:</b> {g.starter} · about {g.minutes} min</p>{(g.steps as string[]).map((x, k) => <p key={k}>{k + 1}. {x}</p>)}
          <p>🏆 {g.best}</p><p className="d-note">⚠️ {(g.mistakes as string[]).join(" · ")}</p><p>🎨 {g.creative}</p></>}
      </Card>
      <Card kicker="🧩 Think it through" title="WOOP or 5 whys">
        <textarea className="d-input" value={problem} onChange={e => setProblem(e.target.value)} placeholder="What's the problem?"/>
        <div className="d-chips">{[["woop", "🎯 WOOP"], ["whys", "❓ 5 whys"]].map(([k, l]) => <button key={k} className={`d-chip ${method === k ? "on" : ""}`} onClick={() => setMethod(k)}>{l}</button>)}</div>
        <button className="d-btn" disabled={problem.trim().length < 3} onClick={() => call<Row>("/lifecoach/think", token, postJson({ problem: problem.trim(), method })).then(setT).catch(e => setMsg(errText(e)))}>Help me think</button>
        {t && <>{(t.steps as string[]).map((x, k) => <p key={k}>{k + 1}. {x}</p>)}<p><b>Next step:</b> {t.next_step}</p></>}
      </Card>
    </div>
    <div className="d-grid-2">
      <Card kicker="✨ Things I noticed in my journal" title="" action={<input className="d-input" type="date" value={day} max={isoDay(new Date())} onChange={e => setDay(e.target.value)}/>}>
        {!js ? <p className="d-note">No journal page that day.</p> : (js.suggestions as Row[]).map(c => <div key={c.title} className="d-row" style={{ gap: 8, padding: "4px 0" }}>
          <span>{c.icon || "✨"}</span><span style={{ flex: 1 }}><b>{c.title}</b><br/><small className="d-note">{c.why}</small></span>
          {c.kind === "task" && <button className="d-chip" onClick={() => call("/tasks", token, postJson({ title: c.title, priority: "medium", ...(c.due_at ? { due_at: c.due_at } : {}) })).then(() => setMsg(`＋ ${c.title}`))}>＋ Task</button>}
          {c.kind === "habit" && <button className="d-chip" onClick={() => call("/habits", token, postJson({ name: c.title })).then(() => setMsg(`＋ ${c.title}`))}>＋ Habit</button>}
          {c.kind === "routine" && <button className="d-chip" onClick={() => call(`/routines/templates/${c.template}`, token, postJson({})).then(() => setMsg("＋ Routine added"))}>＋ Routine</button>}
        </div>)}
      </Card>
      <Card kicker="🔎 Patterns this week" title="">
        {!pats.length ? <p className="d-note">Not enough data yet.</p> : pats.map(p => <div key={p.text} style={{ padding: "4px 0" }}><b>{p.icon} {p.text}</b><p className="d-note">🧪 {p.experiment}</p>
          <button className="d-chip" onClick={() => call("/roadmap/items", token, postJson({ phase: "now", area: p.area || "mind", title: String(p.experiment).slice(0, 200), metric: "manual" })).then(() => setMsg("🧪 Added to your roadmap"))}>＋ Try it</button></div>)}
      </Card>
    </div>
  </div>;
}

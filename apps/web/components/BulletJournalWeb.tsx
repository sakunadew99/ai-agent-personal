"use client";
/* Bullet journal on the web: the same daily / monthly / future logs, migration and collections as the phone.
   Tasks are your normal tasks; events, notes and month items live in the journal. Private: never sent to AI. */
import { useCallback, useEffect, useState } from "react";
import { apiRequest as call, patchJson, postJson, type JsonRecord as Row, errorText as errText } from "@/lib/api";
import { isoDay as iso } from "@/lib/dates";
import { Card, Hero } from "./Charts";

type Bullet = {
  ref: string; id: string; kind: "task" | "event" | "note"; symbol: string; text: string; status: "open" | "done" | "cancelled";
  signifier: "none" | "priority" | "idea"; time: string | null; day: string | null; month?: string; late: boolean; source: "task" | "entry";
};
type Tab = "daily" | "monthly" | "future" | "collections";
const TABS: [Tab, string][] = [["daily", "📓 Daily"], ["monthly", "🗓 Monthly"], ["future", "🔭 Future"], ["collections", "📚 Collections"]];
const KINDS: [string, string][] = [["", "Auto"], ["task", "• Task"], ["event", "○ Event"], ["note", "– Note"]];
const MOOD = ["", "😞", "🙁", "😐", "🙂", "😄"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const today = () => iso(new Date());
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const addMonths = (key: string, n: number) => { const [y, m] = key.split("-").map(Number); const t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
const monthName = (key?: string) => (key ? `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : "");
const pretty = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

export function BulletJournalPage({ token }: { token: string }) {
  const [tab, setTab] = useState<Tab>("daily");
  const [note, setNote] = useState("");
  return <div className="d-dash">
    <Hero kicker="📓 Bullet journal" title="Rapid log, then migrate"
      sub="• task  × done  > moved  < scheduled  ○ event  – note  * priority  ! idea. Private: nothing here goes to the AI."/>
    <div className="d-chips">{TABS.map(([k, l]) => <button key={k} className={`d-chip ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>
    {note && <p className="d-note">{note}</p>}
    {tab === "daily" && <Daily token={token} say={setNote}/>}
    {tab === "monthly" && <Monthly token={token} say={setNote}/>}
    {tab === "future" && <Future token={token} say={setNote}/>}
    {tab === "collections" && <Collections token={token} say={setNote}/>}
  </div>;
}

type P = { token: string; say: (m: string) => void };

/** One bullet with its actions: tick, > tomorrow / a day, < a month, strike out, star, delete. */
function Line({ b, token, say, reload }: P & { b: Bullet; reload: () => void }) {
  const [more, setMore] = useState(false);
  const open = b.status === "open";
  const entry = b.source === "entry";
  const act = (action: string, to?: string) => void call("/bujo/act", token, postJson({ refs: [b.ref], action, ...(to ? { to } : {}) })).then(reload).catch(e => say(errText(e)));
  const sub = [b.time, b.late && b.day ? `from ${pretty(b.day)}` : b.late ? `from ${monthName(b.month)}` : ""].filter(Boolean).join(" · ");
  const months = Array.from({ length: 6 }, (_, i) => addMonths(today().slice(0, 7), i + 1));
  return <div style={{ borderBottom: "1px solid var(--d-line)", padding: "8px 0" }}>
    <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
      <span style={{ width: 12, color: "var(--d-amber)", fontWeight: 900 }}>{b.signifier === "priority" ? "*" : b.signifier === "idea" ? "!" : ""}</span>
      <button className="text-button" title={b.kind === "task" ? (open ? "Tick done" : "Open again") : "Actions"} style={{ width: 22, fontSize: 18, fontWeight: 900, padding: 0 }}
        onClick={() => (b.kind === "task" && b.status !== "cancelled" ? act(open ? "done" : "open") : setMore(m => !m))}>{b.symbol}</button>
      <span style={{ flex: 1, color: open ? "var(--d-text)" : "var(--d-muted)", textDecoration: b.status === "cancelled" ? "line-through" : "none" }}>{b.text}
        {sub && <span className="d-note" style={{ marginLeft: 8, color: b.late ? "var(--d-amber)" : undefined }}>{sub}</span>}</span>
      <button className="text-button" onClick={() => setMore(m => !m)} aria-label="More actions">⋯</button>
    </div>
    {more && <div className="d-row" style={{ marginTop: 6, marginLeft: 42 }}>
      {!open && <button className="d-btn ghost" onClick={() => act("open")}>• Open again</button>}
      {open && <>
        <button className="d-btn ghost" onClick={() => act("move", addDays(today(), 1))}>{"> Tomorrow"}</button>
        <input className="d-input" type="date" min={today()} style={{ maxWidth: 170, minWidth: 140 }} aria-label="Move to a day"
          onChange={e => e.target.value && act("move", e.target.value)}/>
        <select className="d-input" style={{ maxWidth: 170, minWidth: 140 }} defaultValue="" aria-label="Schedule for a month" onChange={e => e.target.value && act("move", e.target.value)}>
          <option value="" disabled>{"< Schedule for…"}</option>{months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select>
        <button className="d-btn ghost" onClick={() => act("cancel")}>✕ Strike out</button>
      </>}
      {entry && <button className="d-btn ghost" onClick={() => void call(`/bujo/entries/${b.id}`, token, patchJson({ signifier: b.signifier === "priority" ? "none" : "priority" })).then(reload).catch(e => say(errText(e)))}>
        {b.signifier === "priority" ? "Remove *" : "* Priority"}</button>}
      {entry && <button className="danger-link" onClick={() => { if (window.confirm("Delete this line?")) void call(`/bujo/entries/${b.id}`, token, { method: "DELETE" }).then(reload).catch(e => say(errText(e))); }}>Delete</button>}
    </div>}
  </div>;
}

function Daily({ token, say }: P) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  const [mig, setMig] = useState<Row | null>(null);
  const load = useCallback((d: string | null) => { call<Row>(`/bujo/day${d ? `?date=${d}` : ""}`, token).then(setV).catch(e => say(errText(e))); }, [token, say]);
  useEffect(() => { load(null); }, [load]);
  if (!v) return <div className="d-empty">Opening your bullet journal…</div>;
  const day = String(v.date);
  const bullets = v.bullets as Bullet[];
  const openTasks = bullets.filter(b => b.kind === "task" && b.status === "open");
  const reload = () => load(day);
  const loadMig = () => void call<Row>("/bujo/migrate", token).then(setMig).catch(e => say(errText(e)));
  async function add() {
    if (!text.trim()) return;
    try { await call("/bujo/entries", token, postJson({ text: text.trim(), day, ...(kind ? { kind } : {}) })); setText(""); reload(); } catch (e) { say(errText(e)); }
  }
  const migItems = mig ? [...(mig.late as Bullet[]), ...(mig.month_items as Bullet[])] : [];
  return <div className="d-grid-2">
    <Card kicker={v.is_today ? "Today" : String(v.weekday)} title={String(v.label)} action={<div className="d-row">
      <button className="d-btn ghost" onClick={() => load(String(v.prev))}>‹</button>
      {!v.is_today && <button className="d-btn ghost" onClick={() => load(null)}>Today</button>}
      <button className="d-btn ghost" onClick={() => load(String(v.next))}>›</button></div>}>
      <div className="d-row">
        <input className="d-input" value={text} maxLength={300} placeholder=". task   o 3pm event   - note   * priority   ! idea" onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") void add(); }}/>
        <button className="d-btn" onClick={() => void add()} disabled={!text.trim()}>Add</button>
      </div>
      <div className="d-chips" style={{ margin: "8px 0" }}>{KINDS.map(([k, l]) => <button key={k} className={`d-chip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{l}</button>)}</div>
      {bullets.length ? bullets.map(b => <Line key={b.ref} b={b} token={token} say={say} reload={reload}/>)
        : <p className="d-note">Nothing logged yet. Start a line with . for a task, o for an event, - for a note.</p>}
      <p className="d-note" style={{ marginTop: 8 }}>{`${(v.counts as Row).open} open · ${(v.counts as Row).done} done. Click a task's • to tick it; ⋯ to move, schedule or strike out.`}</p>
      {v.is_today && new Date().getHours() >= 18 && openTasks.length > 0 && <button className="d-btn ghost" style={{ marginTop: 8 }}
        onClick={() => void call("/bujo/act", token, postJson({ refs: openTasks.slice(0, 50).map(b => b.ref), action: "move", to: String(v.next) })).then(() => { say("Moved to tomorrow"); reload(); }).catch(e => say(errText(e)))}>
        {`🌙 Move today's ${openTasks.length} open task(s) to tomorrow`}</button>}
    </Card>
    <Card kicker="🔁 Migrate" title={Number(v.to_migrate) ? `${v.to_migrate} still open from before today` : "Nothing waiting"}>
      <p className="d-note">Moving a task by hand makes you ask: is this still worth doing? If not, strike it out.</p>
      {!mig ? (Number(v.to_migrate) > 0 && <button className="d-btn" style={{ marginTop: 8 }} onClick={loadMig}>Review them</button>)
        : migItems.length ? migItems.map(b => <div key={b.ref} style={{ borderBottom: "1px solid var(--d-line)", padding: "8px 0" }}>
          <b>{b.signifier === "priority" ? "* " : ""}• {b.text}</b> <span className="d-note">{b.day ? `was due ${pretty(b.day)}` : `parked for ${monthName(b.month)}`}</span>
          <div className="d-row" style={{ marginTop: 6 }}>
            {([["× Done", "done"], ["> Today", "move", String(mig.today)], ["> Tomorrow", "move", String(mig.tomorrow)], ["< Next month", "move", String(mig.next_month)], ["✕ Strike out", "cancel"]] as [string, string, string?][])
              .map(([l, a, to]) => <button key={l} className="d-btn ghost" onClick={() => void call("/bujo/act", token, postJson({ refs: [b.ref], action: a, ...(to ? { to } : {}) }))
                .then(() => { loadMig(); reload(); }).catch(e => say(errText(e)))}>{l}</button>)}
          </div></div>) : <p className="d-note">All clear ✨</p>}
    </Card>
  </div>;
}

function Monthly({ token, say }: P) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const load = useCallback((m: string | null) => { call<Row>(`/bujo/month${m ? `?month=${m}` : ""}`, token).then(setV).catch(e => say(errText(e))); }, [token, say]);
  useEffect(() => { load(null); }, [load]);
  if (!v) return <div className="d-empty">Opening the month…</div>;
  const month = String(v.month);
  const days = v.days as Row[];
  const habits = v.habits as Row[];
  const canAdd = month >= today().slice(0, 7);
  const add = () => void call("/bujo/entries", token, postJson({ text: text.trim(), month })).then(() => { setText(""); load(month); }).catch(e => say(errText(e)));
  return <div className="d-grid-2">
    <Card kicker={v.is_current ? "This month" : "Monthly log"} title={String(v.label)} action={<div className="d-row">
      <button className="d-btn ghost" onClick={() => load(String(v.prev))}>‹</button>
      {!v.is_current && <button className="d-btn ghost" onClick={() => load(null)}>Now</button>}
      <button className="d-btn ghost" onClick={() => load(String(v.next))}>›</button></div>}>
      {days.map(d => <div key={String(d.date)} style={{ display: "flex", gap: 10, padding: "5px 6px", borderBottom: "1px solid var(--d-line)", borderRadius: d.is_today ? 8 : 0,
        background: d.is_today ? "color-mix(in srgb, var(--d-green) 14%, transparent)" : "transparent" }}>
        <span style={{ width: 52, fontWeight: 800, color: d.is_today ? "var(--d-green)" : "var(--d-muted)" }}>{`${d.d} ${d.wd}`}</span>
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(d.events as Row[]).map(e => `○ ${e.time ? `${e.time} ` : ""}${e.text}`).join("   ")}</span>
        <span className="d-note">{[d.notes ? `– ${d.notes}` : "", d.done ? `× ${d.done}` : "", d.open ? `• ${d.open}` : ""].filter(Boolean).join("  ")}</span>
        <span style={{ width: 22, textAlign: "center" }}>{d.mood ? MOOD[Number(d.mood)] : ""}</span>
      </div>)}
      <p className="d-note" style={{ marginTop: 8 }}>{`Moods come from your Journal (${v.mood_days} day(s) this month).`}</p>
    </Card>
    <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
      <Card kicker="This month's list" title="Tasks without a day">
        {(v.tasks as Bullet[]).length ? (v.tasks as Bullet[]).map(b => <Line key={b.ref} b={b} token={token} say={say} reload={() => load(month)}/>)
          : <p className="d-note">Things to do sometime this month.</p>}
        {canAdd ? <div className="d-row" style={{ marginTop: 8 }}>
          <input className="d-input" value={text} maxLength={300} placeholder="Add to this month (. task  o event  - note)" onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && text.trim()) add(); }}/>
          <button className="d-btn" onClick={add} disabled={!text.trim()}>Add</button></div>
          : <p className="d-note">A past month: its open tasks wait in Migrate on today&apos;s page.</p>}
      </Card>
      {habits.length > 0 && <Card kicker="Habit tracker" title="Every day this month">
        <div style={{ overflowX: "auto" }}><table style={{ borderCollapse: "separate", borderSpacing: 3, fontSize: 11 }}><thead><tr><th/>
          {days.map(d => <th key={String(d.date)} style={{ color: d.is_today ? "var(--d-green)" : "var(--d-muted)", fontWeight: 600 }}>{String(d.d)}</th>)}</tr></thead>
          <tbody>{habits.map(h => <tr key={String(h.id)}><td style={{ whiteSpace: "nowrap", paddingRight: 8 }}>{h.icon ? `${h.icon} ` : ""}{String(h.name)}</td>
            {(h.cells as (number | null)[]).map((c, i) => <td key={i} title={c === 1 ? "done" : c === 0 ? "missed" : ""} style={{ width: 14, height: 14, borderRadius: 4,
              background: c === 1 ? "var(--d-green)" : c === 0 ? "var(--d-card2)" : "transparent", border: "1px solid var(--d-line)" }}/>)}</tr>)}</tbody></table></div>
      </Card>}
    </div>
  </div>;
}

function Future({ token, say }: P) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [month, setMonth] = useState("");
  const load = useCallback(() => {
    call<Row>("/bujo/future", token).then(x => { setV(x); setMonth(m => m || String((x.months as Row[])[0]?.month || "")); }).catch(e => say(errText(e)));
  }, [token, say]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <div className="d-empty">Opening the future log…</div>;
  const add = () => void call("/bujo/entries", token, postJson({ text: text.trim(), month })).then(() => { setText(""); say(`Added to ${monthName(month)}`); load(); }).catch(e => say(errText(e)));
  return <>
    <Card kicker="Future log" title="Park it for a later month">
      <div className="d-row">
        <input className="d-input" value={text} maxLength={300} placeholder="e.g. Renew passport   o Trip to Ella   - Mum's birthday" onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && text.trim()) add(); }}/>
        <select className="d-input" style={{ maxWidth: 160 }} value={month} onChange={e => setMonth(e.target.value)} aria-label="Month">
          {(v.months as Row[]).map(m => <option key={String(m.month)} value={String(m.month)}>{monthName(String(m.month))}</option>)}</select>
        <button className="d-btn" onClick={add} disabled={!text.trim()}>Add</button>
      </div>
      <p className="d-note" style={{ marginTop: 6 }}>When the month comes, give an item a day (⋯ → pick a date) and it becomes a real task.</p>
    </Card>
    <div className="d-grid-3">{(v.months as Row[]).map(m => <Card key={String(m.month)} kicker={String(m.label)}>
      {(m.items as Bullet[]).length ? (m.items as Bullet[]).map(b => <Line key={b.ref} b={{ ...b, time: b.day ? `${pretty(b.day)}${b.time ? ` ${b.time}` : ""}` : b.time }}
        token={token} say={say} reload={load}/>) : <p className="d-note">Nothing yet.</p>}
    </Card>)}</div>
  </>;
}

function Collections({ token, say }: P) {
  const [items, setItems] = useState<Row[] | null>(null);
  const [title, setTitle] = useState("");
  const [lines, setLines] = useState<Record<string, string>>({});
  const load = useCallback(() => { call<Row>("/notes?tag=collection", token).then(x => setItems(x.items as Row[])).catch(e => say(errText(e))); }, [token, say]);
  useEffect(() => { load(); }, [load]);
  if (!items) return <div className="d-empty">Opening your collections…</div>;
  const create = (t: string) => t.trim() && void call("/notes", token, postJson({ title: t.trim(), body: "", tags: ["collection"] })).then(() => { setTitle(""); load(); }).catch(e => say(errText(e)));
  const addLine = (n: Row) => {
    const t = (lines[n.id] || "").trim();
    if (!t) return;
    const body = String(n.body || "");
    void call(`/notes/${n.id}`, token, patchJson({ body: `${body}${body && !body.endsWith("\n") ? "\n" : ""}- [ ] ${t}` }))
      .then(() => { setLines(x => ({ ...x, [n.id]: "" })); load(); }).catch(e => say(errText(e)));
  };
  return <>
    <Card kicker="Collections" title="Lists that aren't about one day">
      <div className="d-row">
        <input className="d-input" value={title} maxLength={200} placeholder="New collection: Books to read, Places to visit…" onChange={e => setTitle(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") create(title); }}/>
        <button className="d-btn" onClick={() => create(title)} disabled={!title.trim()}>Make collection</button>
      </div>
      <p className="d-note" style={{ marginTop: 6 }}>They are notes tagged &quot;collection&quot;, so they also show in Notes.</p>
    </Card>
    {!items.length && <div className="d-empty">No collections yet.</div>}
    <div className="d-grid-3">{items.map(n => <Card key={String(n.id)} title={String(n.title || "Untitled")} kicker={n.checklist ? `${n.checklist.done}/${n.checklist.total} done` : "Collection"}>
      {String(n.body || "").split("\n").map((ln, i) => {
        const m = /^\s*- \[( |x|X)\]\s?(.*)$/.exec(ln);
        if (m) return <label key={i} style={{ display: "flex", gap: 8, padding: "3px 0", cursor: "pointer" }}>
          <input type="checkbox" checked={m[1] !== " "} onChange={() => void call(`/notes/${n.id}/toggle/${i}`, token, { method: "POST" }).then(load).catch(e => say(errText(e)))}/>
          <span style={{ textDecoration: m[1] === " " ? "none" : "line-through", color: m[1] === " " ? "var(--d-text)" : "var(--d-muted)" }}>{m[2]}</span></label>;
        return ln.trim() ? <p key={i} className="d-note">{ln}</p> : null;
      })}
      <div className="d-row" style={{ marginTop: 6 }}>
        <input className="d-input" value={lines[n.id] || ""} maxLength={300} placeholder="Add an item" onChange={e => setLines(x => ({ ...x, [n.id]: e.target.value }))}
          onKeyDown={e => { if (e.key === "Enter") addLine(n); }}/>
      </div>
    </Card>)}</div>
  </>;
}

import React, { useCallback, useEffect, useState } from "react";
import { Alert, ScrollView, Text, TouchableOpacity, View } from "react-native";

import type { ApiRecord as Row } from "../api";
import { msg } from "../errors";
import { DateField, isoDate, prettyDate } from "../pickers";
import { Sheet } from "../sheet";
import { Btn, C, Card, chip, Chips, Empty, Field, H2, Kicker, Muted, Screen } from "../ui";
import { Switcher } from "./LifeOs2Screens";

/**
 * Bullet journal: rapid logging on a daily page, a monthly log, a six-month future log, migration and collections.
 * Tasks are your normal tasks; events, notes and month items live in the journal. Private: never sent to AI.
 */
type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type P = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void };
type Bullet = {
  ref: string; id: string; kind: "task" | "event" | "note"; symbol: string; text: string; status: "open" | "done" | "cancelled";
  signifier: "none" | "priority" | "idea"; time: string | null; day: string | null; month?: string; late: boolean; source: "task" | "entry";
};

const TABS = ["daily", "monthly", "future", "collections"] as const;
const TAB_LABELS = { daily: "📓 Daily", monthly: "🗓 Monthly", future: "🔭 Future", collections: "📚 Collections" };
const KINDS = ["auto", "task", "event", "note"] as const;
const KIND_LABELS = { auto: "Auto", task: "• Task", event: "○ Event", note: "– Note" };
const MOOD = ["", "😞", "🙁", "😐", "🙂", "😄"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STARTERS = ["📚 Books to read", "✈️ Places to visit", "🎁 Gift ideas", "🎬 Movies to watch", "💡 Business ideas"];

const pad = (n: number) => String(n).padStart(2, "0");
const phoneToday = () => isoDate(new Date());
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoDate(d); };
const addMonths = (key: string, n: number) => { const [y, m] = key.split("-").map(Number); const t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
const monthName = (key?: string) => (key ? `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : "");
const nextMonths = (n = 6) => Array.from({ length: n }, (_, i) => addMonths(phoneToday().slice(0, 7), i + 1));

export function BulletJournalScreen(p: P) {
  return <Switcher options={TABS} labels={TAB_LABELS} render={t => t === "daily" ? <DayPage {...p}/> : t === "monthly" ? <MonthlyLog {...p}/>
    : t === "future" ? <FutureLog {...p}/> : <Collections {...p}/>}/>;
}

// ------------------------------------------------------------------------------------------------------------- pieces
function BulletLine({ b, onPress, onLong }: { b: Bullet; onPress: () => void; onLong: () => void }) {
  const off = b.status === "cancelled";
  const done = b.status === "done";
  const sub = [b.time, b.late && b.day ? `from ${prettyDate(b.day)}` : b.late ? `from ${monthName(b.month)}` : ""].filter(Boolean).join(" · ");
  return <TouchableOpacity onPress={onPress} onLongPress={onLong} delayLongPress={350} activeOpacity={0.7} accessibilityRole="button"
    accessibilityLabel={`${b.kind}: ${b.text}, ${b.status}`}
    style={{ flexDirection: "row", alignItems: "flex-start", gap: 6, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.line }}>
    <Text style={{ width: 12, color: C.amber, fontWeight: "900", fontSize: 16 }}>{b.signifier === "priority" ? "*" : b.signifier === "idea" ? "!" : " "}</Text>
    <Text style={{ width: 20, color: done ? C.green : off ? C.muted : C.text, fontSize: 18, fontWeight: "900", textAlign: "center" }}>{b.symbol}</Text>
    <View style={{ flex: 1 }}>
      <Text style={{ color: off || done ? C.muted : C.text, fontSize: 15, textDecorationLine: off ? "line-through" : "none" }}>{b.text}</Text>
      {!!sub && <Text style={{ color: b.late ? C.amber : C.muted, fontSize: 12, marginTop: 2 }}>{sub}</Text>}
    </View>
  </TouchableOpacity>;
}

function Pill({ label, onPress, color = C.green }: { label: string; onPress: () => void; color?: string }) {
  return <TouchableOpacity onPress={onPress} style={chip(false, color)} accessibilityRole="button" activeOpacity={0.75}>
    <Text style={{ color: C.text, fontWeight: "700", fontSize: 13 }}>{label}</Text></TouchableOpacity>;
}

function Nav({ label, kicker, onPrev, onNext }: { label: string; kicker: string; onPrev: () => void; onNext: () => void }) {
  const arrow = { color: C.text, fontSize: 28, fontWeight: "900" as const, paddingHorizontal: 10 };
  return <View style={{ flexDirection: "row", alignItems: "center" }}>
    <TouchableOpacity onPress={onPrev} hitSlop={12} accessibilityLabel="Previous"><Text style={arrow}>‹</Text></TouchableOpacity>
    <View style={{ flex: 1, alignItems: "center" }}><Kicker>{kicker}</Kicker><H2>{label}</H2></View>
    <TouchableOpacity onPress={onNext} hitSlop={12} accessibilityLabel="Next"><Text style={arrow}>›</Text></TouchableOpacity>
  </View>;
}

/** Hold a bullet: tick, move > to a day, schedule < to a month, strike it out, star it, or delete a journal line. */
function BulletActions({ b, api, onError, onNotice, onClose, onChanged }: P & { b: Bullet; onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const today = phoneToday();
  const open = b.status === "open";
  const entry = b.source === "entry";
  async function run(fn: () => Promise<unknown>, note?: string) {
    setBusy(true);
    try { await fn(); if (note) onNotice(note); onChanged(); onClose(); } catch (e) { onError(msg(e)); } finally { setBusy(false); }
  }
  const act = (action: string, to?: string, note?: string) => run(() => api("/bujo/act", "POST", { refs: [b.ref], action, ...(to ? { to } : {}) }), note);
  const remove = () => Alert.alert("Delete this line?", b.text, [{ text: "Keep", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void run(() => api(`/bujo/entries/${b.id}`, "DELETE"), "Deleted") }]);
  const kindName = b.kind === "task" ? (entry ? "Month task (future log)" : "Task (also in your Tasks)") : b.kind === "event" ? "Event" : "Note";
  return <Sheet title={`${b.symbol} ${b.text}`} onClose={onClose}>
    <Muted small>{[kindName, b.day ? prettyDate(b.day) : monthName(b.month), b.time].filter(Boolean).join(" · ")}</Muted>
    {open && b.kind === "task" && <Btn title="× Done" onPress={() => act("done")} busy={busy}/>}
    {!open && <Btn title="• Open again" kind="outline" onPress={() => act("open")} busy={busy}/>}
    {open && <>
      <Kicker>{"> MOVE TO A DAY"}</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {b.day !== today && <Pill label="> Today" onPress={() => act("move", today, "Moved to today")}/>}
        <Pill label="> Tomorrow" onPress={() => act("move", addDays(today, 1), "Moved to tomorrow")}/>
      </View>
      <DateField label="Pick a day" value={pick} min={today} onChange={v => { setPick(v); if (v) void act("move", v, `Moved to ${prettyDate(v)}`); }}/>
      <Kicker>{"< SCHEDULE FOR A MONTH"}</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {nextMonths().map(m => <Pill key={m} label={`< ${monthName(m)}`} color={C.blue} onPress={() => act("move", m, `Scheduled for ${monthName(m)}`)}/>)}
      </View>
      <Btn title="✕ Strike out (not worth doing)" kind="outline" onPress={() => act("cancel")} busy={busy}/>
    </>}
    {entry && <Btn title={b.signifier === "priority" ? "Remove * priority" : "* Mark as priority"} kind="link" busy={busy}
      onPress={() => run(() => api(`/bujo/entries/${b.id}`, "PATCH", { signifier: b.signifier === "priority" ? "none" : "priority" }))}/>}
    {entry && <Btn title="Delete this line" kind="danger" onPress={remove} busy={busy}/>}
    {!entry && b.kind === "task" && <Muted small>Edit the title, time or repeat in Tasks. Moving it here moves the task too.</Muted>}
  </Sheet>;
}

// ------------------------------------------------------------------------------------------------------------- daily
function DayPage({ api, onError, onNotice, date, embedded }: P & { date?: string; embedded?: boolean }) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("auto");
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Bullet | null>(null);
  const [migrate, setMigrate] = useState(false);
  const [key, setKey] = useState(false);
  const load = useCallback((d: string | null) => {
    api<Row>(`/bujo/day${d ? `?date=${d}` : ""}`).then(setV).catch(e => onError(msg(e)));
  }, [api, onError]);
  useEffect(() => { load(date ?? null); }, [load, date]);
  const wrap = (c: React.ReactNode) => (embedded ? <>{c}</> : <Screen>{c}</Screen>);
  if (!v) return wrap(<Empty>Opening your bullet journal…</Empty>);
  const day = String(v.date);
  const bullets = (v.bullets || []) as Bullet[];
  const openTasks = bullets.filter(b => b.kind === "task" && b.status === "open");
  const reload = () => load(day);

  async function add() {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    try { await api("/bujo/entries", "POST", { text: t, day, ...(kind === "auto" ? {} : { kind }) }); setText(""); reload(); }
    catch (e) { onError(msg(e)); } finally { setBusy(false); }
  }
  async function tap(b: Bullet) {
    if (b.kind !== "task" || b.status === "cancelled") { setSel(b); return; }
    const action = b.status === "done" ? "open" : "done";
    setV(cur => cur && { ...cur, bullets: (cur.bullets as Bullet[]).map(x => x.ref === b.ref ? { ...x, status: action, symbol: action === "done" ? "×" : "•" } : x) });
    try { await api("/bujo/act", "POST", { refs: [b.ref], action }); } catch (e) { onError(msg(e)); }
    reload();
  }
  const moveAll = () => Alert.alert("Move to tomorrow?", `${openTasks.length} open task(s) go to tomorrow. Strike out anything that isn't worth doing first.`, [
    { text: "Cancel", style: "cancel" },
    { text: "> Move", onPress: () => void api("/bujo/act", "POST", { refs: openTasks.slice(0, 50).map(b => b.ref), action: "move", to: String(v.next) })
      .then(() => { onNotice("Moved to tomorrow"); reload(); }).catch(e => onError(msg(e))) }]);
  const evening = !!v.is_today && new Date().getHours() >= 18 && openTasks.length > 0;
  const counts = (v.counts || {}) as Row;

  return wrap(<>
    {!embedded && <Card>
      <Nav kicker={v.is_today ? "Today" : String(v.weekday)} label={String(v.label)} onPrev={() => load(String(v.prev))} onNext={() => load(String(v.next))}/>
      <Text style={{ color: C.muted, textAlign: "center", marginTop: 4 }}>{`${counts.open ?? 0} open · ${counts.done ?? 0} done`}</Text>
      {!v.is_today && <Btn title="Back to today" kind="link" onPress={() => load(null)}/>}
    </Card>}
    {Number(v.to_migrate) > 0 && <TouchableOpacity onPress={() => setMigrate(true)} activeOpacity={0.8}>
      <Card accent>
        <Text style={{ color: C.text, fontWeight: "900", fontSize: 16 }}>{`🔁 ${v.to_migrate} still open from before today`}</Text>
        <Muted small>Migrate them: tick, move to today, schedule for later, or strike out.</Muted>
      </Card></TouchableOpacity>}
    <Card>
      <Field value={text} onChangeText={setText} placeholder=". task   o 3pm event   - note   * priority   ! idea" voice maxLength={300}
        onSubmitEditing={() => void add()} returnKeyType="done" submitBehavior="submit"/>
      <Chips options={KINDS} value={kind} onChange={setKind} labels={KIND_LABELS}/>
      <Btn title="Add to the log" onPress={() => void add()} busy={busy} disabled={!text.trim()}/>
      <TouchableOpacity onPress={() => setKey(k => !k)}><Text style={{ color: C.muted, fontSize: 12 }}>{key ? "Hide the key" : "ⓘ Key"}</Text></TouchableOpacity>
      {key && <Muted small>{"• task   × done   > moved to a day   < scheduled for a month   struck out = not worth doing\n○ event   – note   * priority   ! idea or inspiration\nStart a line with the symbol (. o - * !) or pick a chip. \"o 3pm Dentist\" saves the time."}</Muted>}
    </Card>
    <Card>
      {bullets.length ? bullets.map(b => <BulletLine key={b.ref} b={b} onPress={() => void tap(b)} onLong={() => setSel(b)}/>)
        : <Muted>Nothing logged yet. Start a line with . for a task, o for an event, - for a note.</Muted>}
      {!!bullets.length && <Muted small>Tap a task to tick it ×. Hold any bullet to move it, schedule it or strike it out.</Muted>}
    </Card>
    {evening && <Card>
      <Muted>{`🌙 ${openTasks.length} task(s) still open today.`}</Muted>
      <Btn title="> Move them to tomorrow" kind="outline" onPress={moveAll}/>
    </Card>}
    {sel && <BulletActions b={sel} api={api} onError={onError} onNotice={onNotice} onClose={() => setSel(null)} onChanged={reload}/>}
    {migrate && <MigrateSheet api={api} onError={onError} onNotice={onNotice} onClose={() => { setMigrate(false); reload(); }}/>}
  </>);
}

/** Monthly migration: everything still open from before today, one decision each. */
function MigrateSheet({ api, onError, onNotice, onClose }: P & { onClose: () => void }) {
  const [v, setV] = useState<Row | null>(null);
  const load = useCallback(() => { api<Row>("/bujo/migrate").then(setV).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  const act = (refs: string[], action: string, to?: string) =>
    void api("/bujo/act", "POST", { refs: refs.slice(0, 50), action, ...(to ? { to } : {}) }).then(load).catch(e => onError(msg(e)));
  const items = v ? [...(v.late as Bullet[]), ...(v.month_items as Bullet[])] : [];
  return <Sheet title="🔁 Migrate" onClose={onClose} full>
    {!v ? <Empty>Gathering what's still open…</Empty> : <>
      <Muted>{String(v.why)}</Muted>
      {!items.length ? <Empty>All clear. Nothing is waiting from before today ✨</Empty> : <>
        {items.length > 1 && <Btn title={`> Move all ${Math.min(items.length, 50)} to today`} kind="outline"
          onPress={() => { act(items.map(b => b.ref), "move", String(v.today)); onNotice("Moved to today"); }}/>}
        {items.map(b => <Card key={b.ref}>
          <Text style={{ color: C.text, fontSize: 15, fontWeight: "700" }}>{`${b.signifier === "priority" ? "* " : ""}• ${b.text}`}</Text>
          <Muted small>{b.day ? `Was due ${prettyDate(b.day)}` : `Parked for ${monthName(b.month)}`}</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Pill label="× Done" onPress={() => act([b.ref], "done")}/>
            <Pill label="> Today" onPress={() => act([b.ref], "move", String(v.today))}/>
            <Pill label="> Tomorrow" onPress={() => act([b.ref], "move", String(v.tomorrow))}/>
            <Pill label="< Next month" color={C.blue} onPress={() => act([b.ref], "move", String(v.next_month))}/>
            <Pill label="✕ Strike out" color={C.red} onPress={() => act([b.ref], "cancel")}/>
          </View>
        </Card>)}
      </>}
    </>}
  </Sheet>;
}

/** For the evening review: today's open tasks, moved to tomorrow in one tap (shown only when there are some). */
export function MoveTodayToTomorrow({ api, onError, onNotice }: P) {
  const [refs, setRefs] = useState<string[]>([]);
  const [next, setNext] = useState("");
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    api<Row>("/bujo/day").then(v => { setNext(String(v.next)); setRefs((v.bullets as Bullet[]).filter(b => b.kind === "task" && b.status === "open").map(b => b.ref)); })
      .catch(() => undefined);
  }, [api]);
  if (!refs.length || moved) return null;
  return <Btn title={`> Move today's ${refs.length} open task(s) to tomorrow`} kind="outline"
    onPress={() => void api("/bujo/act", "POST", { refs: refs.slice(0, 50), action: "move", to: next })
      .then(() => { setMoved(true); onNotice("Moved to tomorrow"); }).catch(e => onError(msg(e)))}/>;
}

// ------------------------------------------------------------------------------------------------------------- monthly
function MonthlyLog({ api, onError, onNotice }: P) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [sel, setSel] = useState<Bullet | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const load = useCallback((m: string | null) => { api<Row>(`/bujo/month${m ? `?month=${m}` : ""}`).then(setV).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(null); }, [load]);
  if (!v) return <Screen><Empty>Opening the month…</Empty></Screen>;
  const month = String(v.month);
  const days = (v.days || []) as Row[];
  const tasks = (v.tasks || []) as Bullet[];
  const habits = (v.habits || []) as Row[];
  const canAdd = month >= phoneToday().slice(0, 7);
  async function add() {
    const t = text.trim();
    if (!t) return;
    try { await api("/bujo/entries", "POST", { text: t, month }); setText(""); load(month); }
    catch (e) { onError(msg(e)); }
  }
  return <Screen onRefresh={() => load(month)}>
    <Card>
      <Nav kicker={v.is_current ? "This month" : "Monthly log"} label={String(v.label)} onPrev={() => load(String(v.prev))} onNext={() => load(String(v.next))}/>
      {!v.is_current && <Btn title="Back to this month" kind="link" onPress={() => load(null)}/>}
    </Card>
    <Card>
      <Kicker>CALENDAR</Kicker>
      {days.map(d => {
        const events = (d.events || []) as Row[];
        const marks = [d.notes ? `– ${d.notes}` : "", d.done ? `× ${d.done}` : "", d.open ? `• ${d.open}` : ""].filter(Boolean).join("  ");
        return <TouchableOpacity key={String(d.date)} onPress={() => setDay(String(d.date))} activeOpacity={0.7}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 7, paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: C.line,
            backgroundColor: d.is_today ? `${C.green}1f` : "transparent", borderRadius: d.is_today ? 8 : 0 }}>
          <Text style={{ width: 46, color: d.is_today ? C.green : C.text2, fontWeight: "800" }}>{`${d.d} ${d.wd}`}</Text>
          <Text style={{ flex: 1, color: C.text }} numberOfLines={1}>{events.map(e => `○ ${e.time ? `${e.time} ` : ""}${e.text}`).join("   ")}</Text>
          {!!marks && <Text style={{ color: C.muted, fontSize: 12 }}>{marks}</Text>}
          <Text style={{ width: 22, textAlign: "center" }}>{d.mood ? MOOD[Number(d.mood)] : ""}</Text>
        </TouchableOpacity>;
      })}
      <Muted small>{`Tap a day to open its page. Moods come from your Journal (${v.mood_days} day(s) this month).`}</Muted>
    </Card>
    <Card>
      <Kicker>THIS MONTH'S LIST</Kicker>
      {tasks.length ? tasks.map(b => <BulletLine key={b.ref} b={b} onPress={() => setSel(b)} onLong={() => setSel(b)}/>)
        : <Muted>Things you want to do sometime this month, without a day yet.</Muted>}
      {canAdd ? <Field value={text} onChangeText={setText} placeholder="Add to this month (. task  o event  - note)"
        maxLength={300} onSubmitEditing={() => void add()} returnKeyType="done"/> : <Muted small>A past month: open tasks from it wait in Migrate on today's page.</Muted>}
      {canAdd && !!text.trim() && <Btn title="Add" onPress={() => void add()}/>}
    </Card>
    {habits.length > 0 && <Card>
      <Kicker>HABIT TRACKER</Kicker>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", gap: 3, marginLeft: 100 }}>
            {days.map(d => <Text key={String(d.date)} style={{ width: 16, fontSize: 9, color: d.is_today ? C.green : C.muted, textAlign: "center" }}>{String(d.d)}</Text>)}
          </View>
          {habits.map(h => <View key={String(h.id)} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Text style={{ width: 97, color: C.text, fontSize: 12 }} numberOfLines={1}>{`${h.icon ? `${h.icon} ` : ""}${h.name}`}</Text>
            {(h.cells as (number | null)[]).map((c, i) => <View key={i} style={{ width: 16, height: 16, borderRadius: 4,
              backgroundColor: c === 1 ? C.green : c === 0 ? C.panel2 : "transparent", borderWidth: 1, borderColor: c === null ? `${C.line}88` : C.line }}/>)}
          </View>)}
        </View>
      </ScrollView>
      <Muted small>Tick habits on the Habits screen; the grid fills in by itself.</Muted>
    </Card>}
    {sel && <BulletActions b={sel} api={api} onError={onError} onNotice={onNotice} onClose={() => setSel(null)} onChanged={() => load(month)}/>}
    {day && <Sheet title={`📓 ${prettyDate(day)}`} onClose={() => { setDay(null); load(month); }} full>
      <DayPage api={api} onError={onError} onNotice={onNotice} date={day} embedded/>
    </Sheet>}
  </Screen>;
}

// ------------------------------------------------------------------------------------------------------------- future
function FutureLog({ api, onError, onNotice }: P) {
  const [v, setV] = useState<Row | null>(null);
  const [text, setText] = useState("");
  const [month, setMonth] = useState("");
  const [sel, setSel] = useState<Bullet | null>(null);
  const load = useCallback(() => {
    api<Row>("/bujo/future").then(x => { setV(x); setMonth(m => m || String((x.months as Row[])[0]?.month || "")); }).catch(e => onError(msg(e)));
  }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <Screen><Empty>Opening the future log…</Empty></Screen>;
  const months = (v.months || []) as Row[];
  async function add() {
    const t = text.trim();
    if (!t || !month) return;
    try { await api("/bujo/entries", "POST", { text: t, month }); setText(""); onNotice(`Added to ${monthName(month)}`); load(); }
    catch (e) { onError(msg(e)); }
  }
  return <Screen onRefresh={load}>
    <Card>
      <Kicker>FUTURE LOG</Kicker>
      <Muted small>Park things for a later month. When the month comes, give them a day and they become real tasks.</Muted>
      <Field value={text} onChangeText={setText} placeholder="e.g. Renew passport   o Trip to Ella   - Mum's birthday" maxLength={300}
        onSubmitEditing={() => void add()} returnKeyType="done"/>
      <Chips options={months.map(m => String(m.month))} value={month} onChange={setMonth} labels={Object.fromEntries(months.map(m => [String(m.month), monthName(String(m.month))]))}/>
      <Btn title={`Add to ${monthName(month)}`} onPress={() => void add()} disabled={!text.trim()}/>
    </Card>
    {months.map(m => <Card key={String(m.month)}>
      <Kicker>{String(m.label).toUpperCase()}</Kicker>
      {(m.items as Bullet[]).length ? (m.items as Bullet[]).map(b => <BulletLine key={b.ref} b={{ ...b, time: b.day ? `${prettyDate(b.day)}${b.time ? ` ${b.time}` : ""}` : b.time }}
        onPress={() => setSel(b)} onLong={() => setSel(b)}/>) : <Muted small>Nothing yet.</Muted>}
    </Card>)}
    {sel && <BulletActions b={sel} api={api} onError={onError} onNotice={onNotice} onClose={() => setSel(null)} onChanged={load}/>}
  </Screen>;
}

// ------------------------------------------------------------------------------------------------------------- collections
function Collections({ api, onError, onNotice }: P) {
  const [items, setItems] = useState<Row[] | null>(null);
  const [title, setTitle] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [line, setLine] = useState("");
  const load = useCallback(() => { api<Row>("/notes?tag=collection").then(x => setItems(x.items as Row[])).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!items) return <Screen><Empty>Opening your collections…</Empty></Screen>;
  const have = new Set(items.map(n => String(n.title).toLowerCase()));
  async function create(t: string) {
    if (!t.trim()) return;
    try { const n = await api<Row>("/notes", "POST", { title: t.trim(), body: "", tags: ["collection"] }); setTitle(""); setOpenId(String(n.id)); onNotice("Collection made"); load(); }
    catch (e) { onError(msg(e)); }
  }
  async function addLine(n: Row) {
    const t = line.trim();
    if (!t) return;
    const body = String(n.body || "");
    try { await api(`/notes/${n.id}`, "PATCH", { body: `${body}${body && !body.endsWith("\n") ? "\n" : ""}- [ ] ${t}` }); setLine(""); load(); }
    catch (e) { onError(msg(e)); }
  }
  const tick = (n: Row, i: number) => void api(`/notes/${n.id}/toggle/${i}`, "POST").then(load).catch(e => onError(msg(e)));
  return <Screen onRefresh={load}>
    <Card>
      <Kicker>COLLECTIONS</Kicker>
      <Muted small>Lists that aren't about one day: books, places, ideas, gifts. They are notes tagged "collection", so they also show in Notes.</Muted>
      <Field value={title} onChangeText={setTitle} placeholder="New collection name" maxLength={200} onSubmitEditing={() => void create(title)} returnKeyType="done"/>
      {!!title.trim() && <Btn title="Make collection" onPress={() => void create(title)}/>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {STARTERS.filter(s => !have.has(s.toLowerCase())).map(s => <Pill key={s} label={`＋ ${s}`} onPress={() => void create(s)}/>)}
      </View>
    </Card>
    {!items.length && <Empty>No collections yet. Start one above.</Empty>}
    {items.map(n => {
      const isOpen = openId === String(n.id);
      const lines = String(n.body || "").split("\n");
      const ck = n.checklist as Row | null;
      return <Card key={String(n.id)}>
        <TouchableOpacity onPress={() => { setOpenId(isOpen ? null : String(n.id)); setLine(""); }} style={{ flexDirection: "row", alignItems: "center" }}>
          <Text style={{ flex: 1, color: C.text, fontSize: 16, fontWeight: "800" }}>{String(n.title || "Untitled")}</Text>
          {!!ck && <Text style={{ color: C.muted, fontSize: 12, marginRight: 8 }}>{`${ck.done}/${ck.total}`}</Text>}
          <Text style={{ color: C.muted, fontSize: 16 }}>{isOpen ? "▾" : "▸"}</Text>
        </TouchableOpacity>
        {isOpen && <>
          {lines.map((ln, i) => {
            const m = /^\s*- \[( |x|X)\]\s?(.*)$/.exec(ln);
            if (m) return <TouchableOpacity key={i} onPress={() => tick(n, i)} style={{ flexDirection: "row", gap: 8, paddingVertical: 5 }}>
              <Text style={{ color: m[1] === " " ? C.text : C.green, fontSize: 16 }}>{m[1] === " " ? "☐" : "☑"}</Text>
              <Text style={{ flex: 1, color: m[1] === " " ? C.text : C.muted, textDecorationLine: m[1] === " " ? "none" : "line-through" }}>{m[2]}</Text>
            </TouchableOpacity>;
            return ln.trim() ? <Text key={i} style={{ color: C.text2 }}>{ln}</Text> : null;
          })}
          <Field value={line} onChangeText={setLine} placeholder="Add an item" maxLength={300} onSubmitEditing={() => void addLine(n)} returnKeyType="done"/>
          {!!line.trim() && <Btn title="Add item" kind="outline" onPress={() => void addLine(n)}/>}
        </>}
      </Card>;
    })}
  </Screen>;
}

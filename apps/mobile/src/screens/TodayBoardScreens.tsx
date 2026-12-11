import { AlarmNative, untilText, wakeStats } from "../alarm";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, FlatList, Linking, Modal, PanResponder, Share, Switch, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { peekToday, todayPath, type ApiRecord as Row } from "../api";
import { Btn, C, Card, Empty, fx, Kicker, Muted, Row as Line, Screen } from "../ui";
import { GapCards } from "./SleepDayScreens";
import { MicButton } from "../voice";
import { askAssistant } from "./ChatScreen";
import { HowToSheet } from "./HowToSheet";
import { msg } from "../errors";
import { isoDay as iso, duration as hm } from "../dates";
import { TeamTodayCard } from "./AiTeamScreens";
import { NowRoutineCard } from "./MyDayScreens";
import { RitualCard } from "./Rituals";
import { TodayPlanCard } from "./SmartCards";
import { CoachCardMobile } from "./StudyCoachScreens";
import { HabitsManager, SnacksCard } from "./QuickWins";
import { TodaySounds } from "./SoundsScreens";
import { WindDownCard } from "./WindDownScreens";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const NAME: Record<string, string> = { sleep: "Sleep", work: "Work", deep_work: "Deep work", meeting: "Meetings", study: "Study", exercise: "Exercise", commute: "Travel",
  chores: "Chores", family: "Family", social: "Friends", rest: "Rest", entertainment: "Fun", wasted: "Time waste", other: "Other", focus: "Focus", unknown: "Not logged" };

/** 24-hour ring: 96 quarter-hour dots coloured by what you did (sleep, work, study, waste…); grey = not logged yet. */
function DayRing({ ring, size = 250, center }: { ring: Row[]; size?: number; center: React.ReactNode }) {
  const slots: string[] = [];
  for (const s of ring) for (let i = 0; i < Number(s.slots); i++) slots.push(String(s.color));
  const dot = 9; const r = size / 2 - dot;
  return <View style={{ width: size, height: size, alignSelf: "center", alignItems: "center", justifyContent: "center" }}>
    {slots.map((c, i) => { const a = (i / 96) * Math.PI * 2 - Math.PI / 2;
      return <View key={i} style={{ position: "absolute", width: dot, height: dot, borderRadius: dot / 2, backgroundColor: c,
        left: size / 2 + r * Math.cos(a) - dot / 2, top: size / 2 + r * Math.sin(a) - dot / 2 }}/>; })}
    {[0, 6, 12, 18].map(h => { const a = (h / 24) * Math.PI * 2 - Math.PI / 2; const rr = r - 20;
      return <Text key={h} style={{ position: "absolute", color: C.muted, fontSize: 10, left: size / 2 + rr * Math.cos(a) - 8, top: size / 2 + rr * Math.sin(a) - 7 }}>{String(h).padStart(2, "0")}</Text>; })}
    {center}
  </View>;
}

function Pop({ show }: { show: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (!show) return; v.setValue(0); Animated.sequence([Animated.spring(v, { toValue: 1, useNativeDriver: true }), Animated.delay(500),
    Animated.timing(v, { toValue: 0, duration: 300, useNativeDriver: true })]).start(); }, [show, v]);
  return <Animated.Text pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: 80, fontSize: 64, opacity: v, transform: [{ scale: v }] }}>🎉</Animated.Text>;
}

/** Today (the Home tab): brief, ring, hours to fill, sleep & water, affirmation, top task, habits, stacking, week, more. Cards can be reordered or hidden. */
const DEFAULT_CARDS = ["brief", "ritual", "coach", "goals", "money", "tasks", "today_plan", "now_routine", "next_event", "ring", "gaps", "sleep_water",
  "affirmation", "winddown", "sounds", "inbox", "top_task", "habits", "snacks", "team", "stacking", "week"];

/** Extra Today cards mount 1.5 s after the screen, so Today's own data gets the network first. */
function Later({ children }: { children: React.ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), 1500); return () => clearTimeout(t); }, []);
  return on ? <>{children}</> : null;
}

export function TodayScreen({ api, onError, onNotice, onOpen, pinnedBar }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onOpen: (t: string) => void;
  pinnedBar?: React.ReactNode }) {
  const hour = new Date().getHours();
  const briefKind = hour < 12 ? "morning" : hour >= 19 ? "night" : null;
  // Starts from the last answer saved on this phone (shown at once), then refreshes with ONE request.
  const saved = useRef(peekToday()).current;
  const [t, setT] = useState<Row | null>(saved?.today ?? null); const [rv, setRv] = useState<Row | null>(saved?.week ?? null); const [cons, setCons] = useState<Row | null>(saved?.consistency ?? null); const [pop, setPop] = useState(0);
  const [prefs, setPrefs] = useState<Row | null>(saved?.prefs ?? null); const [brief, setBrief] = useState<Row | null>(saved?.brief?.kind === briefKind ? saved?.brief : null);
  const [goals, setGoals] = useState<Row | null>(saved?.goals ?? null); const [money, setMoney] = useState<Row | null>(saved?.money ?? null); const [edit, setEdit] = useState(false);
  const [sync, setSync] = useState<"" | "updating" | "offline">(saved ? "updating" : "");
  const [nextAlarm] = useState(() => { try { return AlarmNative?.getStatus().nextAt || 0; } catch { return 0; } });
  const hasData = useRef(!!saved); hasData.current = hasData.current || !!t;
  const load = useCallback(() => {
    setSync(s => (hasData.current ? "updating" : s));
    api<Row>(todayPath()).then(b => {
      if (b.today) setT(b.today);
      if (b.week) setRv(b.week); if (b.consistency) setCons(b.consistency); if (b.prefs) setPrefs(b.prefs); if (b.goals) setGoals(b.goals); if (b.money) setMoney(b.money);
      setBrief(b.brief && b.brief.kind === briefKind ? b.brief : null); setSync("");
    }).catch(e => { if (hasData.current) setSync("offline"); else onError(msg(e)); });
  }, [api, onError, briefKind]);
  useEffect(() => { load(); }, [load]);
  // Taps show at once (optimistic); the server answer then refreshes everything, or the change is undone on an error.
  const habit = (h: Row) => { if (h.done_today) return;
    setT(p => p && { ...p, habits: (p.habits as Row[]).map(x => x.id === h.id ? { ...x, done_today: true, streak: Number(x.streak || 0) + 1 } : x) }); setPop(p => p + 1);
    void api(`/habits/${h.id}/logs`, "POST", {}).then(() => { onNotice(`${h.name} ✓`); load(); }).catch(e => { onError(msg(e)); load(); }); };
  const water = () => {
    setT(p => { if (!p) return p; const w = p.water as Row; const ml = Number(w.today_ml) + 250;
      return { ...p, water: { ...w, today_ml: ml, left_ml: Math.max(0, Number(w.target_ml) - ml), percent: Math.min(100, Math.round(ml / Math.max(1, Number(w.target_ml)) * 100)) } }; });
    void api("/water", "POST", { ml: 250 }).then(() => { onNotice("💧 +250 ml"); load(); }).catch(e => { onError(msg(e)); load(); }); };
  const freeze = (h: Row) => void api<Row>(`/habits/${h.id}/freeze`, "POST").then(r => { onNotice(`🧊 Streak saved: ${r.habit} (${r.streak} days, ${r.balance} pts left)`); load(); }).catch(e => onError(msg(e)));
  const [story, setStory] = useState(false);
  const savePrefs = (patch: Row) => void api<Row>("/settings/prefs", "PATCH", patch).then(setPrefs).catch(e => onError(msg(e)));
  if (!t) return <Screen><Text style={{ color: C.text, fontSize: 24, fontWeight: "900" }}>{`${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"} 👋`}</Text>
    {[90, 150, 250, 110].map((h, i) => <View key={i} style={{ height: h, borderRadius: 26, backgroundColor: C.glass, borderWidth: 1, borderColor: C.glassLine, opacity: 1 - i * 0.18 }}/>)}
    <Muted small>Building your day… (the first time can take a few seconds; after that Today opens instantly)</Muted></Screen>;
  const totals = t.totals as Record<string, number>;
  const legend = Object.entries(totals).filter(([k, v]) => v > 0 && k !== "future").sort((a, b) => b[1] - a[1]);
  // Your saved order first; cards added later (coach, ritual, today plan, routine now, AI team) join at the end.
  const order: string[] = prefs?.cards ? [...(prefs.cards as string[]), ...DEFAULT_CARDS.filter(k => !(prefs.cards as string[]).includes(k))] : DEFAULT_CARDS;
  const hidden: string[] = prefs?.hidden_cards || [];
  const CARD_NAME: Record<string, string> = { brief: "Morning / night brief", goals: "Daily goals", money: "Money plan", tasks: "Today's tasks", next_event: "Next event (Google Calendar)",
    inbox: "Gmail inbox", ring: "24-hour ring", gaps: "Hours to fill in", sleep_water: "Sleep & water", affirmation: "Affirmation",
    top_task: "Most important task", habits: "Habits", stacking: "Habit stacking", week: "This week",
    ritual: "Morning check-in / evening review", coach: "Coach check-in", today_plan: "Smart plan for today", now_routine: "Routine now / next",
    team: "AI team notes", snacks: "Exercise snacks", sounds: "Today's sounds (music & සිංහල affirmations)", winddown: "Wind-down (evenings)" };
  const move = (k: string, d: number) => { const o = [...order]; const i = o.indexOf(k); const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; savePrefs({ cards: o }); };
  const toggle = (k: string) => savePrefs({ hidden_cards: hidden.includes(k) ? hidden.filter(x => x !== k) : [...hidden, k] });
  const cards: Record<string, React.ReactNode> = {
    goals: <DailyGoals api={api} goals={goals} onChange={load} onNotice={onNotice} onCelebrate={() => setPop(p => p + 1)}/>,
    money: money && <TouchableOpacity onPress={() => onOpen("Wealth")}><Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Text style={{ fontSize: 24 }}>💰</Text><View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontWeight: "900" }}>{money.setup_done ? (money.net_worth != null ? `Net worth ${money.currency} ${Math.round(Number(money.net_worth)).toLocaleString()}` : "Your money plan") : "Set up your money plan (2 min)"}</Text>
        <Muted small>{money.setup_done ? `${Number(money.debt) > 0 ? `💳 Debt ${money.currency} ${Math.round(Number(money.debt)).toLocaleString()} · ` : ""}${money.checkin?.done_today ? "✓ checked in today" : "⏱ 10-second money check-in"}${money.checkin?.streak ? ` · 🔥 ${money.checkin.streak}` : ""}` : "Salary, payday, debts → a plan to $1M"}</Muted>
      </View><Text style={{ color: C.green, fontWeight: "900" }}>›</Text></Card></TouchableOpacity>,
    tasks: <TodayTasks api={api} data={t.tasks_today} calendar={String(t.calendar)} onChange={load} onError={onError} onNotice={onNotice} onCelebrate={() => setPop(p => p + 1)}/>,
    next_event: <NextEvent today={t} onOpen={onOpen}/>,
    inbox: <InboxCard api={api} onOpen={onOpen}/>,
    brief: brief && <Card style={{ gap: 6, borderColor: briefKind === "morning" ? "#ffb74d88" : "#7c4dff88" }}>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 17 }}>{brief.title}</Text>
      {!!brief.line && <Muted small>{brief.line}</Muted>}
      {(brief.steps as string[]).map((x, i) => <Text key={i} style={{ color: C.text, lineHeight: 21 }}>{`${i + 1}. ${x}`}</Text>)}
      {briefKind === "night" && <Btn kind="outline" title="🙏 Write gratitude" onPress={() => onOpen("Mindset")}/>}
      {briefKind === "morning" && <Btn title="🗓 Build today's plan" onPress={() => void api("/planner/generate", "POST", { scope: "day" }).then(() => { onNotice("🗓 Today's plan is ready"); onOpen("Plan"); }).catch(e => onError(msg(e)))}/>}
    </Card>,
    ring: <Card style={{ paddingVertical: 16 }}>
      <DayRing ring={t.ring as Row[]} center={<View style={{ alignItems: "center" }}>
        <Text style={{ color: C.green, fontSize: 26, fontWeight: "900" }}>{hm(Number(t.productive_minutes))}</Text><Muted small>productive</Muted>
        <Text style={{ color: C.red, fontWeight: "800", marginTop: 6 }}>{hm(Number(t.wasted_minutes))}</Text><Muted small>time waste</Muted></View>}/>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center", marginTop: 8 }}>{legend.map(([k, v]) =>
        <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: C.panel2 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: (t.colors as Row)[k] || "#455a64" }}/><Text style={{ color: C.text, fontSize: 11 }}>{`${NAME[k] || k} ${hm(v)}`}</Text></View>)}</View>
    </Card>,
    gaps: <GapCards api={api} day={iso(new Date())} onError={onError} onNotice={onNotice} onSaved={load}/>,
    sleep_water: <View style={{ flexDirection: "row", gap: 10 }}>
      <TouchableOpacity style={{ flex: 1 }} onPress={() => onOpen("Sleep")}><Card style={{ gap: 2 }}><Text style={{ fontSize: 22 }}>😴</Text>
        <Text style={{ color: C.text, fontWeight: "900", fontSize: 18 }}>{t.sleep ? `${t.sleep.hours} h` : "—"}</Text>
        <Muted small>{t.sleep ? `${t.sleep.bed} → ${t.sleep.wake}` : "No sleep data yet"}</Muted></Card></TouchableOpacity>
      <TouchableOpacity style={{ flex: 1 }} onPress={() => onOpen("Water")}><Card style={{ gap: 2 }}>
        <Line><Text style={{ fontSize: 22 }}>💧</Text><View style={{ flex: 1 }}/><TouchableOpacity onPress={water}><Text style={{ color: "#4fc3f7", fontWeight: "900" }}>+250</Text></TouchableOpacity></Line>
        <Text style={{ color: C.text, fontWeight: "900", fontSize: 18 }}>{`${t.water.percent}%`}</Text>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: C.line }}><View style={{ width: `${Math.min(100, Number(t.water.percent))}%`, height: 6, borderRadius: 3, backgroundColor: "#4fc3f7" }}/></View>
        <Muted small>{`${t.water.left_ml} ml to go`}</Muted></Card></TouchableOpacity>
    </View>,
    affirmation: t.affirmation && <TouchableOpacity onPress={() => onOpen("Mindset")}><View style={[{ borderRadius: 26, padding: 18, backgroundColor: "#7c4dff" },
      { backgroundImage: "linear-gradient(135deg, #a98bff 0%, #7c4dff 55%, #5b2fd6 100%)" } as object, fx.glow("#7c4dff")]}>
      <Text style={{ color: "#ffffffcc", fontSize: 11, fontWeight: "800" }}>{t.affirm_read ? "✨ AFFIRMATION · READ TODAY ✓" : "✨ TODAY'S AFFIRMATION · TAP TO READ"}</Text>
      <Text style={{ color: "#fff", fontSize: 17, fontWeight: "900", lineHeight: 24, marginTop: 4 }}>{t.affirmation.text}</Text></View></TouchableOpacity>,
    top_task: <Card style={{ gap: 4 }}><Kicker>🎯 MOST IMPORTANT NOW</Kicker><Text style={{ color: C.text, fontWeight: "800" }}>{t.top_task ? t.top_task.title : "No open tasks"}</Text>
      <Muted small>{t.top_task_answer}</Muted>
      {t.top_task && <Btn kind="outline" title="✓ Done" onPress={() => void api(`/tasks/${t.top_task.id}/complete`, "PATCH").then(() => { setPop(p => p + 1); load(); }).catch(e => onError(msg(e)))}/>}</Card>,
    habits: (t.habits as Row[]).length > 0 && <Card style={{ gap: 8 }}><Line><Kicker>HABITS TODAY</Kicker><View style={{ flex: 1 }}/>
      <TouchableOpacity onPress={() => onOpen("Board")}><Text style={{ color: C.green, fontSize: 12 }}>Board →</Text></TouchableOpacity></Line>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(t.habits as Row[]).map(h => <TouchableOpacity key={h.id} onPress={() => habit(h)}
        style={{ paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, borderWidth: 1.5, minWidth: "46%", flexGrow: 1,
          borderColor: h.done_today ? C.green : h.status === "must" || h.status === "restart" ? C.amber : C.line, backgroundColor: h.done_today ? C.greenSoft : "transparent" }}>
        <Text style={{ color: C.text, fontWeight: "800" }}>{`${h.done_today ? "✅" : h.icon} ${h.name}`}</Text>
        <Muted small>{h.done_today ? `🔥 ${h.streak} · strength ${h.strength}` : h.status === "must" ? `Never miss twice · tiny: ${h.tiny}` : h.status === "restart" ? `Restart today · ${h.tiny}` : `strength ${h.strength}`}</Muted>
        {!!h.can_freeze && <TouchableOpacity onPress={() => freeze(h)} style={{ marginTop: 4, alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: "#4fc3f733" }}>
          <Text style={{ color: "#4fc3f7", fontSize: 11, fontWeight: "900" }}>{`🧊 Save streak · ${h.freeze_cost} pts`}</Text></TouchableOpacity>}
      </TouchableOpacity>)}</View></Card>,
    ritual: <Later><RitualCard api={api} onError={onError} onNotice={onNotice}/></Later>,
    coach: <Later><CoachCardMobile api={api} onError={onError}/></Later>,
    today_plan: <Later><TodayPlanCard api={api} onOpen={onOpen}/></Later>,
    now_routine: <Later><NowRoutineCard api={api} onOpen={() => onOpen("Plan")}/></Later>,
    team: <Later><TeamTodayCard api={api} onError={onError} onNotice={onNotice} onOpen={onOpen}/></Later>,
    snacks: <Later><SnacksCard api={api} onError={onError} onNotice={onNotice}/></Later>,
    sounds: <Later><TodaySounds api={api} onError={onError} onNotice={onNotice} compact/></Later>,
    winddown: <Later><WindDownCard api={api} onError={onError} onNotice={onNotice} compact/></Later>,
    stacking: cons && (cons.stacking as Row[]).length > 0 && <Card style={{ gap: 4 }}><Kicker>🔗 HABIT STACKING IDEAS</Kicker>{(cons.stacking as Row[]).map(s => <Text key={s.text} style={{ color: C.text }}>{`• ${s.text}`}</Text>)}</Card>,
    week: rv && <Card style={{ gap: 6 }}>
      <Line><Kicker>📅 THIS WEEK</Kicker><View style={{ flex: 1 }}/><Text style={{ color: C.green, fontWeight: "900", fontSize: 18 }}>{`${rv.score}`}</Text></Line>
      <Muted small>{`Productive ${hm(Number(rv.productive_minutes))} · waste ${hm(Number(rv.wasted_minutes))} · sleep ${rv.sleep_avg_minutes ? `${(Number(rv.sleep_avg_minutes) / 60).toFixed(1)} h avg` : "—"} · water goal ${rv.water_days_met}/7 days · ${rv.tasks_done} tasks done`}</Muted>
      {(rv.wins as string[]).map(w => <Text key={w} style={{ color: C.green }}>{`✓ ${w}`}</Text>)}
      {(rv.fixes as string[]).map(w => <Text key={w} style={{ color: C.amber }}>{`→ ${w}`}</Text>)}
      <Text style={{ color: C.text, fontWeight: "800" }}>{`One change for next week: ${rv.one_change}`}</Text>
      <Btn kind="outline" title="▶ Play my week story" onPress={() => setStory(true)}/>
      {story && <WeekStory rv={rv} onClose={() => setStory(false)}/>}</Card>,
  };
  return <Screen onRefresh={load}>
    <Line><Text style={{ color: C.muted, fontSize: 14, fontWeight: "700", flex: 1 }}>{`📅 ${new Date().toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}`}</Text>
      <TouchableOpacity onPress={() => setEdit(e => !e)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: C.glass, borderWidth: 1, borderColor: C.glassLine }}>
        <Text style={{ color: C.green, fontWeight: "900", fontSize: 12.5 }}>{edit ? "✓ Done" : "✏️ Customize"}</Text></TouchableOpacity></Line>
    {!!sync && <Muted small>{sync === "updating" ? "↻ Updating…" : "📴 Offline: showing what was saved on this phone"}</Muted>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <TouchableOpacity onPress={() => onOpen("Assistant")} activeOpacity={0.85} style={[{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 26, backgroundColor: C.panel, borderWidth: 1, borderColor: C.glassLine }, fx.hero(), fx.shadow(0.7)]}>
        <View style={[{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }, fx.accent(), fx.glow()]}><Text style={{ fontSize: 20 }}>✨</Text></View><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "900" }}>Tell Sakuna what to do</Text>
          <Muted small>“Drank 500 ml water; add milk to my buy list and remind me to call Amma at 6pm”</Muted></View></TouchableOpacity>
      <MicButton size={52} onError={onError} onText={spoken => { if (spoken.trim()) { askAssistant(spoken); onOpen("Assistant"); } }}/>
    </View>
    {nextAlarm > 0 && <TouchableOpacity onPress={() => onOpen("Alarm")} activeOpacity={0.85} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 22, backgroundColor: C.glass, borderWidth: 1, borderColor: C.glassLine }}>
      <Text style={{ fontSize: 22 }}>⏰</Text><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "900" }}>{`Next alarm ${untilText(nextAlarm)}`}</Text>
        <Muted small>{wakeStats().streak ? `🔥 ${wakeStats().streak}-day wake streak` : "Wake-up challenges + stay-awake guard"}</Muted></View><Text style={{ color: C.green, fontWeight: "900" }}>›</Text></TouchableOpacity>}
    <TouchableOpacity onPress={() => onOpen("HQ")} activeOpacity={0.85} style={[{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 26, backgroundColor: "#1a237e" },
      { backgroundImage: "linear-gradient(135deg, #5c6bc0 0%, #303f9f 55%, #1a237e 100%)" } as object, fx.glow("#3f51b5")]}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.16)", alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 22 }}>🏢</Text></View><View style={{ flex: 1 }}><Text style={{ color: "#fff", fontWeight: "900" }}>Enter Sakuna HQ</Text>
        <Text style={{ color: "#c5cae9", fontSize: 12 }}>Your day, money and goals as a living 3D office</Text></View><Text style={{ color: "#fff", fontWeight: "900" }}>›</Text></TouchableOpacity>
    {pinnedBar}
    {edit ? <Card style={{ gap: 8 }}><Kicker>ARRANGE YOUR TODAY</Kicker>{order.map((k, i) => <Line key={k}>
      <Switch value={!hidden.includes(k)} onValueChange={() => toggle(k)}/><Text style={{ color: hidden.includes(k) ? C.muted : C.text, flex: 1 }}>{CARD_NAME[k] || k}</Text>
      <TouchableOpacity disabled={i === 0} onPress={() => move(k, -1)}><Text style={{ color: i === 0 ? C.line : C.text, fontSize: 18, paddingHorizontal: 8 }}>▲</Text></TouchableOpacity>
      <TouchableOpacity disabled={i === order.length - 1} onPress={() => move(k, 1)}><Text style={{ color: i === order.length - 1 ? C.line : C.text, fontSize: 18, paddingHorizontal: 8 }}>▼</Text></TouchableOpacity>
    </Line>)}<Muted small>Pin screens from Settings & profile or by long-pressing them in Hubs.</Muted></Card>
      : order.filter(k => !hidden.includes(k)).map(k => cards[k] ? <View key={k}>{cards[k]}</View> : null)}
    <Pop show={pop}/>
  </Screen>;
}

/** Life board: tasks in Now / Next / Later, habits by strength, goals by progress. */
export function BoardScreen({ api, onError, onNotice, onOpen, top }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onOpen: (t: string) => void; top?: React.ReactNode }) {
  const [tab, setTab] = useState<"tasks" | "habits" | "goals">("tasks"); const [tasks, setTasks] = useState<Row[]>([]); const [cons, setCons] = useState<Row | null>(null);
  const [prog, setProg] = useState<Row | null>(null); const [pop, setPop] = useState(0);
  const load = useCallback(() => {
    api<Row[]>("/tasks").then(r => setTasks((r as Row[]).filter(x => ["inbox", "todo", "in_progress"].includes(x.status)))).catch(e => onError(msg(e)));
    api<Row>("/consistency").then(setCons).catch(() => undefined); api<Row>("/progress").then(setProg).catch(() => undefined);
  }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  const today = new Date(); today.setHours(23, 59, 59);
  const week = new Date(today.getTime() + 6 * 86400000);
  const col = (x: Row) => { const d = x.due_at ? new Date(x.due_at) : null;
    return x.status === "in_progress" || (d && d <= today) ? "now" : (d && d <= week) || x.priority === "high" ? "next" : "later"; };
  const complete = (x: Row) => void api(`/tasks/${x.id}/complete`, "PATCH").then(() => { setPop(p => p + 1); onNotice(`✓ ${x.title}`); load(); }).catch(e => onError(msg(e)));
  const bump = (x: Row) => void api(`/tasks/${x.id}`, "PATCH", { priority: ({ low: "medium", medium: "high", high: "low" } as Row)[x.priority] || "medium" }).then(load).catch(e => onError(msg(e)));
  const PR: Record<string, string> = { high: C.red, medium: C.amber, low: C.muted };
  const COLS: [string, string, string][] = [["now", "🔥 Now", "#ef5350"], ["next", "⏭ Next", "#ffb74d"], ["later", "🗂 Later", "#78909c"]];
  return <Screen onRefresh={load}>
    {top}
    <View style={{ flexDirection: "row", gap: 6 }}>{([["tasks", "✅ Tasks"], ["habits", "🔁 Habits"], ["goals", "🎯 Goals"]] as const).map(([k, l]) =>
      <TouchableOpacity key={k} onPress={() => setTab(k)} style={{ flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 14, backgroundColor: tab === k ? C.green : C.panel2 }}>
        <Text style={{ color: tab === k ? C.greenDark : C.text, fontWeight: "800" }}>{l}</Text></TouchableOpacity>)}</View>
    {tab === "tasks" && <>{COLS.map(([k, label, color]) => { const list = tasks.filter(x => col(x) === k);
      return <View key={k} style={{ gap: 8 }}>
        <Text style={{ color, fontWeight: "900", fontSize: 15 }}>{`${label} · ${list.length}`}</Text>
        {list.length ? list.map(x => <View key={x.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 16, backgroundColor: C.panel, borderLeftWidth: 4, borderLeftColor: PR[x.priority] || C.line }}>
          <TouchableOpacity onPress={() => complete(x)} style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: C.green }}/>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "700" }}>{x.title}</Text>
            <Muted small>{[x.due_at ? new Date(x.due_at).toLocaleDateString([], { day: "numeric", month: "short" }) : null, x.duration_minutes ? `${x.duration_minutes} min` : null, x.category].filter(Boolean).join(" · ")}</Muted></View>
          <TouchableOpacity onPress={() => bump(x)}><Text style={{ color: PR[x.priority], fontSize: 11, fontWeight: "900" }}>{String(x.priority).toUpperCase()}</Text></TouchableOpacity>
        </View>) : <Muted small>Nothing here.</Muted>}
      </View>; })}<Muted small>Tap the circle to finish a task, tap the priority to change it.</Muted></>}
    {tab === "habits" && <HabitsManager api={api} onError={onError} onNotice={onNotice} onChanged={load}/>}
    {tab === "habits" && cons && <>{(cons.habits as Row[]).length ? (cons.habits as Row[]).map(h => <Card key={h.id} style={{ gap: 6 }}>
      <Line><Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{`${h.icon} ${h.name}`}</Text><Text style={{ color: C.green, fontWeight: "900" }}>{h.strength}</Text></Line>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: C.line }}><View style={{ width: `${h.strength}%`, height: 8, borderRadius: 4, backgroundColor: h.strength >= 60 ? C.green : h.strength >= 30 ? C.amber : C.red }}/></View>
      <Muted small>{`${h.level} · 🔥 ${h.streak} · day ${h.journey_day}/66 · this week ${h.week_done}/${h.week_target}`}</Muted>
      <Text style={{ color: h.status === "done" ? C.green : h.status === "todo" ? C.muted : C.amber, fontSize: 13 }}>{h.nudge}</Text></Card>)
      : <Empty>No habits yet. Tap Manage above to add one.</Empty>}
      {(cons.tips as string[]).map(x => <Muted key={x} small>{`💡 ${x}`}</Muted>)}</>}
    {tab === "goals" && prog && <>{(prog.goals as Row[]).length ? (prog.goals as Row[]).map(g => <TouchableOpacity key={g.id} onPress={() => onOpen("Dreams")}><Card style={{ gap: 6 }}>
      <Line><Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{g.title}</Text><Text style={{ color: C.muted, fontSize: 11 }}>{String(g.priority).toUpperCase()}</Text></Line>
      <View style={{ height: 10, borderRadius: 5, backgroundColor: C.line }}><View style={{ width: `${g.progress_percent ?? 0}%`, height: 10, borderRadius: 5, backgroundColor: g.pace === "behind" ? C.amber : C.green }}/></View>
      <Muted small>{[g.progress_percent != null ? `${g.progress_percent}%` : "no % yet", g.pace ? String(g.pace).replace("_", " ") : null, g.days_left != null ? `${g.days_left} days left` : null, `${g.tasks_open} open tasks`].filter(Boolean).join(" · ")}</Muted>
      {!!g.next_action && <Text style={{ color: C.green, fontSize: 13 }}>{`Next: ${g.next_action}`}</Text>}</Card></TouchableOpacity>)
      : <Empty>No active goals yet.</Empty>}</>}
    <Pop show={pop}/>
  </Screen>;
}


/** This week at a glance (same numbers as Today): score, productive vs waste, sleep, water, wins, fixes, one change. */
export function WeekReviewCard({ api }: { api: Api }) {
  const [rv, setRv] = useState<Row | null>(null);
  useEffect(() => { api<Row>("/review/week").then(setRv).catch(() => undefined); }, [api]);
  if (!rv) return null;
  return <Card style={{ gap: 6 }} accent>
    <Line><Kicker>📅 YOUR WEEK</Kicker><View style={{ flex: 1 }}/><Text style={{ color: C.green, fontWeight: "900", fontSize: 22 }}>{`${rv.score}`}</Text></Line>
    <Muted small>{`Productive ${hm(Number(rv.productive_minutes))} · waste ${hm(Number(rv.wasted_minutes))} · sleep ${rv.sleep_avg_minutes ? `${(Number(rv.sleep_avg_minutes) / 60).toFixed(1)} h` : "—"} · water ${rv.water_days_met}/7 · ${rv.tasks_done} tasks · habits ${rv.habits_avg_strength ?? "—"}/100`}</Muted>
    {(rv.wins as string[]).map(w => <Text key={w} style={{ color: C.green }}>{`✓ ${w}`}</Text>)}
    {(rv.fixes as string[]).map(w => <Text key={w} style={{ color: C.amber }}>{`→ ${w}`}</Text>)}
    <Text style={{ color: C.text, fontWeight: "800" }}>{`One change: ${rv.one_change}`}</Text>
  </Card>;
}

/** Body hub overview: last night's sleep, water today, latest weight and this week's habit strength. */
export function BodyOverview({ api, onOpen }: { api: Api; onOpen: (t: string) => void }) {
  const [t, setT] = useState<Row | null>(null); const [b, setB] = useState<Row | null>(null);
  useEffect(() => { api<Row>("/today").then(setT).catch(() => undefined); api<Row>("/body").then(setB).catch(() => undefined); }, [api]);
  const w = b?.changes?.weight_kg;
  const tiles: [string, string, string, string][] = [
    ["😴", t?.sleep ? `${t.sleep.hours} h` : "—", "sleep", "Sleep"], ["💧", t ? `${t.water.percent}%` : "—", "water", "Water"],
    ["⚖️", w ? `${w.latest} kg` : "—", "weight", "Body"], ["🏃", t ? `${Math.round(Number((t.totals as Row)?.exercise || 0))} min` : "—", "exercise today", "Gym"]];
  return <View style={{ flexDirection: "row", gap: 8 }}>{tiles.map(([icon, val, label, target]) =>
    <TouchableOpacity key={label} onPress={() => onOpen(target)} style={{ flex: 1, backgroundColor: C.panel, borderRadius: 16, padding: 10, alignItems: "center", gap: 2 }}>
      <Text style={{ fontSize: 20 }}>{icon}</Text><Text style={{ color: C.text, fontWeight: "900" }}>{val}</Text><Text style={{ color: C.muted, fontSize: 10 }}>{label}</Text></TouchableOpacity>)}</View>;
}


const PRI: Record<string, string> = { high: "#ef5350", medium: "#ffb74d", low: "#78909c" };

/** Today's tasks: big check circles, time / late chips, add to Google Calendar, move to tomorrow, quick add, done list. */
export function TodayTasks({ api, data, calendar, onChange, onError, onNotice, onCelebrate }: { api: Api; data: Row; calendar: string; onChange: () => void;
  onError: (m: string) => void; onNotice: (m: string) => void; onCelebrate: () => void }) {
  const [text, setText] = useState(""); const [showDone, setShowDone] = useState(false); const [busy, setBusy] = useState<string>("");
  const [gone, setGone] = useState<string[]>([]);                // finished / moved here, waiting for the server
  const [how, setHow] = useState<Row | null>(null);
  useEffect(() => { setGone([]); }, [data]);
  const open = ((data?.open || []) as Row[]).filter(t => !gone.includes(String(t.id))); const done = (data?.done || []) as Row[];
  const total = open.length + Number(data?.done_count || 0); const pct = total ? Math.round(Number(data?.done_count || 0) / total * 100) : 0;
  const run = (id: string, p: Promise<unknown>, okMsg: string, celebrate = false) => { setBusy(id);
    void p.then(() => { onNotice(okMsg); if (celebrate) onCelebrate(); onChange(); }).catch(e => onError(msg(e))).finally(() => setBusy("")); };
  const hide = (t: Row) => setGone(g => [...g, String(t.id)]);
  const unhide = (t: Row) => setGone(g => g.filter(x => x !== String(t.id)));
  const complete = (t: Row) => { hide(t); onCelebrate();
    void api(`/tasks/${t.id}/complete`, "PATCH").then(() => { onNotice(`✓ ${t.title}`); onChange(); }).catch(e => { unhide(t); onError(msg(e)); }); };
  const tomorrow = (t: Row) => { const d = new Date(); d.setDate(d.getDate() + 1); const [hh, mm] = String(t.due || "09:00").split(":").map(Number); d.setHours(hh, mm, 0, 0);
    hide(t); void api(`/tasks/${t.id}`, "PATCH", { due_at: d.toISOString() }).then(() => { onNotice("⏭ Moved to tomorrow"); onChange(); }).catch(e => { unhide(t); onError(msg(e)); }); };
  const toCal = (t: Row) => run(t.id, api(`/tasks/${t.id}/calendar`, "POST", { popup_minutes: 10 }), "📅 Added to Google Calendar with a 10-min reminder");
  const add = () => { const title = text.trim(); if (!title) return; const d = new Date(); d.setHours(Math.min(22, d.getHours() + 2), 0, 0, 0);
    run("new", api("/tasks", "POST", { title: title.slice(0, 200), due_at: d.toISOString(), priority: "medium" }), "＋ Added for today"); setText(""); };
  return <Card style={{ gap: 10, borderColor: C.green + "55" }}>
    <Line><Text style={{ color: C.text, fontWeight: "900", fontSize: 17, flex: 1 }}>✅ Today's tasks</Text>
      <Text style={{ color: C.green, fontWeight: "900" }}>{`${data?.done_count || 0}/${total}`}</Text></Line>
    <View style={{ height: 8, borderRadius: 4, backgroundColor: C.line, overflow: "hidden" }}><View style={{ width: `${pct}%`, height: 8, backgroundColor: C.green }}/></View>
    {open.length === 0 ? <Text style={{ color: C.muted }}>{total ? "🎉 Everything for today is done!" : "Nothing due today. Add one small thing that moves a goal."}</Text>
      : open.map(t => <SwipeRow key={t.id} onRight={() => complete(t)} onLeft={() => tomorrow(t)}><View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 16, backgroundColor: C.panel2,
        borderLeftWidth: 4, borderLeftColor: PRI[t.priority] || C.line, opacity: busy === t.id ? 0.5 : 1 }}>
        <TouchableOpacity onPress={() => complete(t)} accessibilityLabel={`Complete ${t.title}`} style={{ width: 30, height: 30, borderRadius: 15, borderWidth: 2.5, borderColor: C.green,
          alignItems: "center", justifyContent: "center" }}><Text style={{ color: C.green, fontSize: 14 }}>{busy === t.id ? "…" : ""}</Text></TouchableOpacity>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: C.text, fontWeight: "800" }} numberOfLines={2}>{t.title}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
            {t.overdue_days > 0 ? <Text style={{ color: "#fff", backgroundColor: C.red, fontSize: 10, fontWeight: "800", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8 }}>{`${t.overdue_days}d late`}</Text>
              : t.due ? <Text style={{ color: t.overdue ? "#fff" : C.text, backgroundColor: t.overdue ? C.red : C.line, fontSize: 10, fontWeight: "800", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8 }}>{`⏰ ${t.due}`}</Text> : null}
            {!!t.minutes && <Text style={{ color: C.muted, fontSize: 10 }}>{`⏱ ${t.minutes}m`}</Text>}
            {t.status === "in_progress" && <Text style={{ color: C.blue, fontSize: 10, fontWeight: "800" }}>in progress</Text>}
            {t.on_calendar && <Text style={{ color: "#29b6f6", fontSize: 10 }}>📅 on calendar</Text>}
          </View>
        </View>
        {calendar === "connected" && !t.on_calendar && <TouchableOpacity onPress={() => toCal(t)} accessibilityLabel="Add to Google Calendar"><Text style={{ fontSize: 18 }}>📅</Text></TouchableOpacity>}
        <TouchableOpacity onPress={() => setHow(t)} accessibilityLabel="How to do this well"><Text style={{ fontSize: 18 }}>✨</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => tomorrow(t)} accessibilityLabel="Move to tomorrow"><Text style={{ fontSize: 18 }}>⏭</Text></TouchableOpacity>
      </View></SwipeRow>)}
    {how && <HowToSheet api={api} title={String(how.title)} target={{ type: "task", id: String(how.id) }} onClose={() => setHow(null)} onNotice={onNotice}/>}
    {open.length > 0 && <Muted small>Swipe a task right for ✓ done, left for ⏭ tomorrow.</Muted>}
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12 }}>
      <Text style={{ color: C.green, fontSize: 18 }}>＋</Text>
      <TextInput value={text} onChangeText={setText} onSubmitEditing={add} placeholder="Add a task for today…" placeholderTextColor={C.muted} returnKeyType="done"
        style={{ flex: 1, color: C.text, paddingVertical: 10 }}/>
      {!!text.trim() && <TouchableOpacity onPress={add}><Text style={{ color: C.green, fontWeight: "900" }}>Add</Text></TouchableOpacity>}
    </View>
    {done.length > 0 && <TouchableOpacity onPress={() => setShowDone(s => !s)}><Muted small>{`✓ ${data.done_count} done today ${showDone ? "▴" : "▾"}`}</Muted></TouchableOpacity>}
    {showDone && done.map(d => <Text key={d.id} style={{ color: C.muted, textDecorationLine: "line-through" }}>{`✓ ${d.title}`}</Text>)}
  </Card>;
}

/** The 5 daily goals as rings; finishing all of them unlocks a bonus. */
export function DailyGoals({ api, goals, onChange, onNotice, onCelebrate }: { api: Api; goals: Row | null; onChange: () => void; onNotice: (m: string) => void; onCelebrate: () => void }) {
  if (!goals) return null;
  const items = goals.items as Row[];
  const claim = () => void api<Row>("/nudges/claim", "POST").then(r => { onNotice(r.message); if (r.ok && r.points) onCelebrate(); onChange(); }).catch(() => undefined);
  return <Card style={{ gap: 10, borderColor: "#b48cff66" }}>
    <Line><Text style={{ color: C.text, fontWeight: "900", fontSize: 17, flex: 1 }}>🎁 Daily goals</Text>
      <Text style={{ color: "#b48cff", fontWeight: "900" }}>{`${goals.done}/${goals.total} · +${goals.bonus}`}</Text></Line>
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{items.map(i => <View key={i.key} style={{ alignItems: "center", gap: 4, width: "19%" }}>
      <View style={{ width: 50, height: 50, borderRadius: 25, borderWidth: 3, borderColor: i.done ? C.green : C.line, backgroundColor: i.done ? C.greenSoft : "transparent",
        alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 22 }}>{i.done ? "✅" : i.icon}</Text></View>
      <Text style={{ color: C.text, fontSize: 10, fontWeight: "700", textAlign: "center" }} numberOfLines={1}>{i.label}</Text>
      <Text style={{ color: i.done ? C.green : C.muted, fontSize: 9 }}>{i.progress}</Text></View>)}</View>
    {goals.complete && !goals.claimed ? <Btn title={`🏆 Claim +${goals.bonus} bonus`} onPress={claim}/>
      : goals.claimed ? <Text style={{ color: C.green, fontWeight: "800", textAlign: "center" }}>🏆 Bonus claimed today. Amazing!</Text>
      : <Muted small>{`${goals.total - goals.done} more to unlock +${goals.bonus} points. Small wins add up.`}</Muted>}
  </Card>;
}

/** Next calendar event + today's list, or a prompt to connect Google Calendar. */
export function NextEvent({ today, onOpen }: { today: Row; onOpen: (t: string) => void }) {
  const evs = (today.events || []) as Row[];
  if (today.calendar !== "connected") return <TouchableOpacity onPress={() => onOpen("Profile")}><Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
    <Text style={{ fontSize: 24 }}>📅</Text><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>Connect Google Calendar</Text>
      <Muted small>{today.calendar === "expired" ? "Your connection expired. Tap to reconnect." : "See meetings on your ring and add tasks with reminders."}</Muted></View>
    <Text style={{ color: C.green }}>›</Text></Card></TouchableOpacity>;
  const n = today.next_event as Row | null;
  return <Card style={{ gap: 6, borderColor: "#29b6f666" }}>
    <Kicker>📅 NEXT UP</Kicker>
    {n ? <><Text style={{ color: C.text, fontWeight: "900", fontSize: 17 }}>{n.title}</Text>
      <Text style={{ color: "#29b6f6", fontWeight: "800" }}>{`${n.start}–${n.end} · ${n.in_minutes <= 0 ? "now" : n.in_minutes < 60 ? `in ${n.in_minutes} min` : `in ${Math.floor(n.in_minutes / 60)} h ${n.in_minutes % 60} min`}`}</Text></>
      : <Muted small>No more events today.</Muted>}
    {evs.filter(e => e !== n).slice(0, 4).map((e, i) => <Text key={i} style={{ color: e.upcoming ? C.text : C.muted, fontSize: 12 }}>{`${e.all_day ? "All day" : `${e.start}–${e.end}`} · ${e.title}`}</Text>)}
  </Card>;
}

/** Unread primary emails (read-only). */
export function InboxCard({ api, onOpen }: { api: Api; onOpen: (t: string) => void }) {
  const [m, setM] = useState<Row | null>(null);
  useEffect(() => { api<Row>("/gmail/inbox").then(setM).catch(() => undefined); }, [api]);
  if (!m || m.status === "not_connected") return null;
  if (m.status !== "connected") return <TouchableOpacity onPress={() => onOpen("Profile")}><Card><Text style={{ color: C.amber }}>📧 Gmail needs reconnecting. Tap to fix.</Text></Card></TouchableOpacity>;
  return <Card style={{ gap: 6 }}>
    <Line><Kicker>{`📧 INBOX · ${m.unread} UNREAD`}</Kicker></Line>
    {(m.emails as Row[]).length ? (m.emails as Row[]).slice(0, 3).map(e => <TouchableOpacity key={e.id} onPress={() => void Linking.openURL(e.url)}>
      <View style={{ paddingVertical: 4 }}><Text style={{ color: C.text, fontWeight: "800" }} numberOfLines={1}>{e.subject}</Text>
        <Muted small>{`${e.from} · ${e.snippet}`.slice(0, 110)}</Muted></View></TouchableOpacity>) : <Muted small>Inbox zero. 🎉</Muted>}
    <Muted small>Read-only: Sakuna never sends or deletes email.</Muted>
  </Card>;
}


/** Plan → Day: today's Google Calendar events (from the same cached Today answer), or a prompt to connect. */
export function CalendarDay({ api, onOpen }: { api: Api; onOpen: (t: string) => void }) {
  const [b, setB] = useState<Row | null>(() => peekToday());
  useEffect(() => { api<Row>(todayPath()).then(setB).catch(() => undefined); }, [api]);
  const t = b?.today;
  if (!t) return null;
  if (t.calendar !== "connected") return <TouchableOpacity onPress={() => onOpen("Profile")}><Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
    <Text style={{ fontSize: 22 }}>📅</Text><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{t.calendar === "expired" ? "Google Calendar needs reconnecting" : "See your meetings here"}</Text>
      <Muted small>Settings → Connections → Google Calendar</Muted></View><Text style={{ color: C.green, fontWeight: "900" }}>›</Text></Card></TouchableOpacity>;
  const evs = (t.events as Row[]) || [];
  return <Card style={{ gap: 8 }}><Kicker>{`📅 GOOGLE CALENDAR TODAY · ${evs.length}`}</Kicker>
    {evs.length ? evs.map((e, i) => <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 10, opacity: e.upcoming || e.all_day ? 1 : 0.5 }}>
      <View style={{ width: 62, paddingVertical: 4, borderRadius: 8, alignItems: "center", backgroundColor: "#29b6f633" }}><Text style={{ color: "#29b6f6", fontWeight: "900", fontSize: 12 }}>{e.all_day ? "All day" : e.start}</Text></View>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "700" }} numberOfLines={1}>{`${e.from_sakuna ? "✅ " : ""}${e.title}`}</Text>
        {!e.all_day && <Muted small>{`until ${e.end} · ${e.minutes} min`}</Muted>}</View></View>) : <Muted small>No events today. Your time plan below has the whole day.</Muted>}
  </Card>;
}

/** Plan → Week / Month: your Google Calendar events grouped by day, with ‹ › to move through weeks or months. */
export function CalendarRange({ api, mode, onOpen }: { api: Api; mode: "week" | "month"; onOpen: (t: string) => void }) {
  const [off, setOff] = useState(0);
  const [v, setV] = useState<Row | null>(null);
  const now = new Date();
  const start = mode === "week"
    ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + off * 7)
    : new Date(now.getFullYear(), now.getMonth() + off, 1);
  const end = mode === "week" ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) : new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const key = `${start.toISOString()}|${end.toISOString()}`;
  useEffect(() => { setV(null); api<Row>(`/calendar/events?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`).then(setV).catch(() => setV({ status: "error", events: [] })); }, [api, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = mode === "week" ? `${start.toLocaleDateString([], { day: "numeric", month: "short" })} – ${new Date(end.getTime() - 86400000).toLocaleDateString([], { day: "numeric", month: "short" })}`
    : start.toLocaleDateString([], { month: "long", year: "numeric" });
  const groups = new Map<string, Row[]>();
  for (const e of ((v?.events as Row[]) || [])) {
    const d = e.all_day && e.start_date ? new Date(`${e.start_date}T12:00:00`) : new Date(e.start);
    const k = iso(d); groups.set(k, [...(groups.get(k) || []), e]);
  }
  const today = iso(new Date());
  return <Card style={{ gap: 8 }}>
    <Line><Kicker>{`📅 GOOGLE CALENDAR · ${title.toUpperCase()}`}</Kicker><View style={{ flex: 1 }}/>
      <TouchableOpacity onPress={() => setOff(o => o - 1)} style={{ paddingHorizontal: 10 }}><Text style={{ color: C.text, fontSize: 18, fontWeight: "900" }}>‹</Text></TouchableOpacity>
      {off !== 0 && <TouchableOpacity onPress={() => setOff(0)}><Text style={{ color: C.green, fontSize: 12, fontWeight: "800" }}>Now</Text></TouchableOpacity>}
      <TouchableOpacity onPress={() => setOff(o => o + 1)} style={{ paddingHorizontal: 10 }}><Text style={{ color: C.text, fontSize: 18, fontWeight: "900" }}>›</Text></TouchableOpacity></Line>
    {!v ? <Muted small>Loading…</Muted> : v.status !== "connected"
      ? <TouchableOpacity onPress={() => onOpen("Profile")}><Muted small>{v.status === "expired" ? "⚠️ Google Calendar needs reconnecting: Settings → Connections ›" : "Connect Google Calendar to see meetings here: Settings → Connections ›"}</Muted></TouchableOpacity>
      : groups.size === 0 ? <Muted small>No events in this {mode}.</Muted>
      : [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, list]) => <View key={d} style={{ gap: 4 }}>
        <Text style={{ color: d === today ? C.green : C.muted, fontWeight: "900", fontSize: 12 }}>{`${new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}${d === today ? " · today" : ""}`}</Text>
        {list.map((e, i) => <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <View style={{ width: 56, paddingVertical: 3, borderRadius: 8, alignItems: "center", backgroundColor: "#29b6f633" }}>
            <Text style={{ color: "#29b6f6", fontWeight: "900", fontSize: 11 }}>{e.all_day ? "All day" : new Date(e.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</Text></View>
          <Text style={{ color: C.text, flex: 1 }} numberOfLines={1}>{`${e.from_sakuna ? "✅ " : ""}${e.title}`}</Text></View>)}
      </View>)}
  </Card>;
}


/** Swipe a row: right past 90 px = onRight (✓ done), left = onLeft (⏭ tomorrow). Short or vertical drags scroll the page as usual. */
function SwipeRow({ children, onRight, onLeft }: { children: React.ReactNode; onRight: () => void; onLeft: () => void }) {
  const x = useRef(new Animated.Value(0)).current;
  const [dir, setDir] = useState(0);
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8,
    onPanResponderMove: (_e, g) => { x.setValue(g.dx); setDir(Math.sign(g.dx)); },
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: (_e, g) => {
      if (g.dx > 90) Animated.timing(x, { toValue: 500, duration: 160, useNativeDriver: true }).start(() => { onRight(); x.setValue(0); });
      else if (g.dx < -90) Animated.timing(x, { toValue: -500, duration: 160, useNativeDriver: true }).start(() => { onLeft(); x.setValue(0); });
      else Animated.spring(x, { toValue: 0, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
  })).current;
  return <View>
    <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: 16, flexDirection: "row", alignItems: "center", paddingHorizontal: 16,
      justifyContent: dir >= 0 ? "flex-start" : "flex-end", backgroundColor: dir >= 0 ? C.green : "#29b6f6" }}>
      <Text style={{ color: "#fff", fontWeight: "900" }}>{dir >= 0 ? "✓ Done" : "Tomorrow ⏭"}</Text></View>
    <Animated.View style={{ transform: [{ translateX: x }] }} {...pan.panHandlers}>{children}</Animated.View>
  </View>;
}

/** "My week" story: full-screen slides you swipe through, with a share button (text, so it works everywhere). */
function WeekStory({ rv, onClose }: { rv: Row; onClose: () => void }) {
  const { width } = useWindowDimensions();
  const [i, setI] = useState(0);
  const hh = (m: number) => `${Math.floor(m / 60)}h ${m % 60}m`;
  const slides: { bg: string; emoji: string; big: string; title: string; lines: string[] }[] = [
    { bg: "#00c853", emoji: "🏆", big: `${rv.score}`, title: "Your week score", lines: ["out of 100", "Swipe to see the story →"] },
    { bg: "#7c4dff", emoji: "⏱", big: hh(Number(rv.productive_minutes || 0)), title: "Productive time", lines: [`Time waste: ${hh(Number(rv.wasted_minutes || 0))}`] },
    { bg: "#29b6f6", emoji: "😴💧", big: rv.sleep_avg_minutes ? `${(Number(rv.sleep_avg_minutes) / 60).toFixed(1)} h` : "—", title: "Average sleep",
      lines: [`Water goal on ${rv.water_days_met}/7 days`] },
    { bg: "#ff9100", emoji: "✅", big: `${rv.tasks_done}`, title: "Tasks done", lines: ((rv.wins as string[]) || []).slice(0, 3).map(w => `✓ ${w}`) },
    { bg: "#ef5350", emoji: "🎯", big: "Next week", title: "One change", lines: [String(rv.one_change || ""), ...((rv.fixes as string[]) || []).slice(0, 2).map(f => `→ ${f}`)] },
  ];
  const share = () => void Share.share({ message: `My week with Sakuna 🌱\nScore ${rv.score}/100 · productive ${hh(Number(rv.productive_minutes || 0))} · ${rv.tasks_done} tasks done · water goal ${rv.water_days_met}/7 days\nNext week: ${rv.one_change}` });
  return <Modal visible animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: slides[i].bg }}>
      <View style={{ flexDirection: "row", gap: 4, padding: 12, paddingTop: 40 }}>{slides.map((_, k) => <View key={k} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: k <= i ? "#fff" : "#ffffff55" }}/>)}</View>
      <FlatList horizontal pagingEnabled showsHorizontalScrollIndicator={false} data={slides} keyExtractor={(_, k) => String(k)}
        onMomentumScrollEnd={e => setI(Math.round(e.nativeEvent.contentOffset.x / width))}
        renderItem={({ item }) => <View style={{ width, flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 }}>
          <Text style={{ fontSize: 64 }}>{item.emoji}</Text>
          <Text style={{ color: "#ffffffcc", fontSize: 16, fontWeight: "800", letterSpacing: 1 }}>{item.title.toUpperCase()}</Text>
          <Text style={{ color: "#fff", fontSize: 54, fontWeight: "900", textAlign: "center" }}>{item.big}</Text>
          {item.lines.filter(Boolean).map((l, k) => <Text key={k} style={{ color: "#fff", fontSize: 17, fontWeight: "700", textAlign: "center" }}>{l}</Text>)}
        </View>}/>
      <View style={{ flexDirection: "row", gap: 10, padding: 20, paddingBottom: 36 }}>
        <TouchableOpacity onPress={share} style={{ flex: 1, alignItems: "center", padding: 14, borderRadius: 16, backgroundColor: "#ffffff33" }}><Text style={{ color: "#fff", fontWeight: "900" }}>↗ Share</Text></TouchableOpacity>
        <TouchableOpacity onPress={onClose} style={{ flex: 1, alignItems: "center", padding: 14, borderRadius: 16, backgroundColor: "#fff" }}><Text style={{ color: slides[i].bg, fontWeight: "900" }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

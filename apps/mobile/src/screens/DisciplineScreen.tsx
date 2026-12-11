import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Animated, AppState, Easing, Linking, Modal, Switch, Text, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { ApiRecord as Row } from "../api";
import { Bars, Hero, Meter, Ring } from "../charts";
import { Btn, C, Card, Empty, Field, Kicker, Muted, Row as Line, Screen } from "../ui";
import { msg } from "../errors";
import { Shield, parseLists, errorText, filterStatus, setFilterWatch, type FilterStatus } from "../shield";
import { scheduleTrickyHour } from "../notify";
import { ShareWeekCard } from "./QuickWins";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const TINT = "#8f7bff";
const HEADS_UP_KEY = "sakuna.trickyHour";
const PARTNER_KEY = "sakuna.partner";
const RISK_COLOR: Record<string, string> = { low: C.green, medium: C.amber, high: C.red };

function Pill({ label, on, onPress }: { label: string; on?: boolean; onPress: () => void }) {
  return <TouchableOpacity onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, borderWidth: 1,
    borderColor: on ? TINT : C.line, backgroundColor: on ? TINT + "33" : "transparent" }}><Text style={{ color: on ? C.text : C.muted, fontWeight: "700" }}>{label}</Text></TouchableOpacity>;
}

function RideItOut({ minutes, onEnd }: { minutes: number; onEnd: () => void }) {
  const [left, setLeft] = useState(minutes * 60);
  useEffect(() => { const t = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000); return () => clearInterval(t); }, []);
  const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
  return <Card style={{ borderColor: TINT, alignItems: "center", gap: 8 }}>
    <Kicker>RIDE IT OUT</Kicker>
    <Ring value={100 - left / (minutes * 60) * 100} size={120} color={TINT} label={`${mm}:${ss}`} sub={left ? "KEEP GOING" : "DONE"}/>
    <Muted small>{left ? "The urge peaks and fades. Stay busy with your choice until the timer ends." : "You made it through. That's a real win."}</Muted>
    <Btn kind="outline" title={left ? "Stop timer" : "Close"} onPress={onEnd}/>
  </Card>;
}

/** Lock every Shield block list for 30 minutes (Shield must be set up with at least one list). */
function lockNow(minutes: number, onNotice: (m: string) => void, onError: (m: string) => void) {
  try {
    if (!Shield) { onError("Shield works in the Android app"); return; }
    const ids = parseLists(Shield.getLists()).map(l => l.id);
    if (!ids.length) { onError("Make a block list first: Focus → Shield"); return; }
    Shield.startSession(minutes, ids);
    onNotice(`🔒 Blocked for ${minutes} minutes`);
  } catch (e) { onError(errorText(e)); }
}

const SOS_STEPS = [
  { until: 15, title: "Stop. Hands off the phone.", body: "Say it: \"This is an urge. It will pass.\" Naming it makes it weaker." },
  { until: 45, title: "Breathe with the circle", body: "In for 4 as it grows, out for 6 as it shrinks. Slow breathing calms your body." },
  { until: 70, title: "Remember why", body: "" },
  { until: 90, title: "Now change what you're doing", body: "" },
];

/** SOS: full-screen 90-second urge surfing with breathing, your why and your plan, plus lock-apps and call-a-friend. */
function SosMode({ api, g, onClose, onError, onNotice, onSlip }: { api: Api; g: Row; onClose: (changed: boolean) => void; onError: (m: string) => void;
  onNotice: (m: string) => void; onSlip: () => void }) {
  const [t, setT] = useState(0); const [eventId, setEventId] = useState<string | null>(null); const [timer, setTimer] = useState(false);
  const [partner, setPartner] = useState<{ name: string; phone: string } | null>(null);
  const scale = useRef(new Animated.Value(0.6)).current; const started = useRef(false);
  useEffect(() => {
    if (!started.current) {        // one urge check-in per SOS, even if the screen re-renders
      started.current = true;
      void api<Row>(`/discipline/goals/${g.id}/checkin`, "POST", { kind: "urge", note: "SOS" }).then(r => setEventId(String((r.goal.recent as Row[])[0]?.id || "")))
        .catch(e => onError(msg(e)));
    }
    SecureStore.getItemAsync(PARTNER_KEY).then(v => { if (v) setPartner(JSON.parse(v)); }).catch(() => undefined);
    const tick = setInterval(() => setT(s => s + 1), 1000);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(scale, { toValue: 1, duration: 4000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(scale, { toValue: 0.6, duration: 6000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => { clearInterval(tick); loop.stop(); };
  }, [api, g.id, onError, scale]);
  const step = SOS_STEPS.find(s => t < s.until) || SOS_STEPS[SOS_STEPS.length - 1];
  const plans = Object.values((g.plans || {}) as Record<string, string>);
  const body = step.title === "Remember why" ? (g.reasons || "Think of the person you're becoming: focused, healthy and proud. One choice now moves you there.")
    : step.title.startsWith("Now") ? (plans[0] ? `Your plan: ${plans[0]}` : `Pick one: ${(g.replacements as string[]).slice(0, 3).join(" · ")}`) : step.body;
  const end = (stayed: boolean) => {
    if (!eventId) { onClose(true); return; }
    void api(`/discipline/events/${eventId}`, "PATCH", { stayed, action: "SOS" }).then(() => {
      onNotice(stayed ? "You rode it out 💪 That's a win on your calendar." : "Thanks for being honest. Let's restart."); onClose(true); if (!stayed) onSlip();
    }).catch(e => onError(msg(e)));
  };
  const done = t >= 90;
  return <Modal visible animationType="fade" onRequestClose={() => onClose(true)}>
    <View style={{ flex: 1, backgroundColor: "#0b0820", padding: 20, paddingTop: 48, gap: 14 }}>
      <Line><Text style={{ color: "#fff", fontWeight: "900", fontSize: 18, flex: 1 }}>🆘 SOS · urge surfing</Text>
        <Btn kind="link" title="Close" onPress={() => onClose(true)}/></Line>
      <View style={{ alignItems: "center", justifyContent: "center", height: 230 }}>
        <Animated.View style={{ width: 210, height: 210, borderRadius: 105, backgroundColor: TINT + "55", borderWidth: 2, borderColor: TINT, transform: [{ scale }] }}/>
        <Text style={{ position: "absolute", color: "#fff", fontSize: 40, fontWeight: "900" }}>{done ? "✓" : `${90 - t}`}</Text>
      </View>
      <Text style={{ color: "#fff", fontSize: 22, fontWeight: "900", textAlign: "center" }}>{done ? "You made it to 90 seconds" : step.title}</Text>
      <Text style={{ color: "#d9d4ff", fontSize: 16, lineHeight: 24, textAlign: "center" }}>{done ? "How is it now?" : body}</Text>
      {timer && <RideItOut minutes={10} onEnd={() => setTimer(false)}/>}
      <View style={{ flex: 1 }}/>
      {done ? <View style={{ gap: 8 }}>
        <Btn title="It passed ✓" onPress={() => end(true)}/>
        {!timer && <Btn kind="outline" title="Still strong: 10 more minutes" onPress={() => setTimer(true)}/>}
        <Btn kind="link" title="I slipped" onPress={() => end(false)}/>
      </View> : null}
      <Line>
        <Btn kind="outline" title="🔒 Lock apps 30 min" onPress={() => lockNow(30, onNotice, onError)} style={{ flex: 1 }}/>
        {partner?.phone ? <Btn kind="outline" title={`📞 ${partner.name || "Call"}`} onPress={() => void Linking.openURL(`tel:${partner.phone}`)} style={{ flex: 1 }}/> : null}
      </Line>
      <Muted small>Cold water on your face, or walk out of the room, works fast too.</Muted>
    </View>
  </Modal>;
}

function NewGoal({ api, data, onDone, onError }: { api: Api; data: Row; onDone: () => void; onError: (m: string) => void }) {
  const [kind, setKind] = useState<string>("porn_free"); const [label, setLabel] = useState<string>("");
  const [reasons, setReasons] = useState<string>(""); const [picked, setPicked] = useState<string[]>([]); const [own, setOwn] = useState<string>("");
  const [daysAgo, setDaysAgo] = useState<string>("0");
  const save = () => {
    const d = new Date(); d.setDate(d.getDate() - Math.max(0, parseInt(daysAgo, 10) || 0));
    const reps = [...picked, ...own.split(",").map(s => s.trim()).filter(Boolean)];
    void api("/discipline/goals", "POST", { kind, label: label.trim() || undefined, reasons: reasons.trim() || undefined, replacements: reps,
      started_on: d.toISOString().slice(0, 10) }).then(onDone).catch(e => onError(msg(e)));
  };
  return <Card style={{ gap: 10 }}>
    <Kicker>START A COMMITMENT</Kicker>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{Object.entries(data.kinds as Record<string, string>).map(([k, l]) => <Pill key={k} label={l} on={kind === k} onPress={() => setKind(k)}/>)}</View>
    <Field label="Name shown on screen (kept neutral)" value={label} onChangeText={setLabel} placeholder="Self-control"/>
    <Field label="Your why (shown when you need motivation)" value={reasons} onChangeText={setReasons} placeholder="More focus, energy and confidence…" multiline/>
    <Field label="Already going for how many days?" value={daysAgo} onChangeText={setDaysAgo} keyboardType="number-pad"/>
    <Muted small>Healthy replacements (pick a few):</Muted>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(data.default_replacements as string[]).map(r => <Pill key={r} label={r} on={picked.includes(r)}
      onPress={() => setPicked(p => p.includes(r) ? p.filter(x => x !== r) : [...p, r])}/>)}</View>
    <Field value={own} onChangeText={setOwn} placeholder="Your own, separated by commas (gym, yoga, guitar…)"/>
    <Btn title="Start" onPress={save}/>
  </Card>;
}

function RiskCard({ g }: { g: Row }) {
  const r = g.risk as Row; const color = RISK_COLOR[r.level] || TINT;
  const [on, setOn] = useState(false);
  useEffect(() => { SecureStore.getItemAsync(HEADS_UP_KEY).then(v => setOn(!!v)).catch(() => undefined); }, []);
  useEffect(() => { if (on) void scheduleTrickyHour(Number(r.peak.start)); }, [on, r.peak.start]);   // keep the time in step with your data
  const toggle = (v: boolean) => { setOn(v); void (v ? SecureStore.setItemAsync(HEADS_UP_KEY, "1") : SecureStore.deleteItemAsync(HEADS_UP_KEY)); if (!v) void scheduleTrickyHour(null); };
  return <Card style={{ gap: 8, borderColor: color }}>
    <Kicker>{`📡 RISK TODAY · ${String(r.level).toUpperCase()}`}</Kicker>
    <Meter value={Number(r.score)} color={color} right={`${r.score}/100`}/>
    {(r.reasons as string[]).map(x => <Text key={x} style={{ color: C.text, lineHeight: 20 }}>{`• ${x}`}</Text>)}
    <Muted small>{`Tricky time: ${r.peak.label}${r.peak.from_data ? " (from your check-ins)" : " (late night is risky for most people; check in to learn yours)"}`}</Muted>
    <Line><Text style={{ color: C.text, flex: 1 }}>Heads-up 30 min before, every day</Text><Switch value={on} onValueChange={toggle}/></Line>
  </Card>;
}

function MissionCard({ api, g, onChange, onError, onNotice, filterOn }: { api: Api; g: Row; onChange: (g: Row) => void; onError: (m: string) => void;
  onNotice: (m: string) => void; filterOn?: boolean }) {
  const p = g.phase as Row; const m = g.mission as Row;
  const mark = (done: boolean, note = "Mission done ✓ +5 XP") => void api<Row>(`/discipline/goals/${g.id}/mission`, "POST", { done })
    .then(x => { onChange(x); if (done) onNotice(note); }).catch(e => onError(msg(e)));
  const auto = useRef(false);
  useEffect(() => {      // "Turn on the adult-site filter": the phone can see it's on, so it ticks itself once
    if (filterOn && !m.done && !auto.current && /adult-site filter/i.test(String(m.text))) { auto.current = true; mark(true, "🛡 Your filter is on: mission done ✓ +5 XP"); }
  }, [filterOn, m.done, m.text]);   // eslint-disable-line react-hooks/exhaustive-deps
  return <Card style={{ gap: 8 }}>
    <Kicker>{`🗺 90-DAY PROGRAMME · ${String(p.name).toUpperCase()}${p.of ? ` · DAY ${p.day} OF ${p.of}` : ""}`}</Kicker>
    <View style={{ flexDirection: "row", gap: 4 }}>{(p.phases as string[]).map((x, i) => <View key={x} style={{ flex: 1, gap: 3 }}>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: i < p.index ? TINT : i === p.index ? TINT + "aa" : C.line }}/>
      <Text style={{ color: i === p.index ? C.text : C.muted, fontSize: 10, fontWeight: "800" }}>{x}</Text></View>)}</View>
    <Muted small>{p.about}</Muted>
    <View style={{ padding: 12, borderRadius: 14, backgroundColor: m.done ? C.green + "22" : C.panel2, gap: 6 }}>
      <Text style={{ color: C.muted, fontSize: 11, fontWeight: "800" }}>{`TODAY'S MISSION · ${m.total} DONE SO FAR`}</Text>
      <Text style={{ color: C.text, fontSize: 16, fontWeight: "800", lineHeight: 22 }}>{m.text}</Text>
      {m.done ? <Line><Text style={{ color: C.green, fontWeight: "900", flex: 1 }}>✓ Done today</Text><Btn kind="link" title="Undo" onPress={() => mark(false)}/></Line>
        : <Btn title="✓ Mission done" onPress={() => mark(true)}/>}
    </View>
    <Text style={{ color: C.text, lineHeight: 21 }}>{`💡 ${g.lesson}`}</Text>
  </Card>;
}

function CalendarCard({ g }: { g: Row }) {
  const days = g.calendar as Row[];
  const color: Record<string, string> = { clean: TINT, won: C.green, reset: C.red, before: C.line };
  const weeks: Row[][] = []; for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return <Card style={{ gap: 8 }}>
    <Kicker>{`📅 LAST ${Math.round(days.length / 7)} WEEKS`}</Kicker>
    <View style={{ flexDirection: "row", gap: 4 }}>{weeks.map((w, i) => <View key={i} style={{ flex: 1, gap: 4 }}>
      {w.map(d => <View key={String(d.date)} style={{ aspectRatio: 1, borderRadius: 4, backgroundColor: color[d.s] || C.line, opacity: d.s === "before" ? 0.4 : 1 }}/>)}</View>)}</View>
    <Muted small>{"🟪 good day · 🟩 urge beaten · 🟥 reset · oldest on the left"}</Muted>
  </Card>;
}

function PatternsCard({ g }: { g: Row }) {
  const pt = g.patterns as Row;
  if (!pt.events_60d) return <Card><Kicker>🧭 YOUR PATTERNS</Kicker><Muted small>Check in when an urge comes. After a few check-ins you'll see your tricky hours and days here.</Muted></Card>;
  const hours = pt.hours as number[]; const wd = pt.weekdays as number[];
  return <Card style={{ gap: 10 }}>
    <Kicker>{`🧭 YOUR PATTERNS · ${pt.events_60d} TOUGH MOMENTS IN 60 DAYS`}</Kicker>
    <Muted small>By hour (resets count double)</Muted>
    <Bars height={90} data={hours.map((v, h) => ({ label: h % 3 === 0 ? String(h) : "", value: v, color: h >= pt.peak.start && h < pt.peak.start + 2 ? C.red : TINT }))}/>
    <Muted small>By day</Muted>
    <Bars height={80} data={["M", "T", "W", "T", "F", "S", "S"].map((l, i) => ({ label: l, value: wd[i], color: TINT }))}/>
    {pt.top_day && <Text style={{ color: C.text }}>{`Toughest day: ${pt.top_day} · tricky time ${pt.peak.label}`}</Text>}
    {pt.sleep_link && <Text style={{ color: C.text, lineHeight: 21 }}>{`😴 ${pt.sleep_link}`}</Text>}
    {pt.lapse_line && <Text style={{ color: C.text, lineHeight: 21 }}>{`📍 ${pt.lapse_line}`}</Text>}
    {((pt.where as Row[] | undefined) || []).length + ((pt.before as Row[] | undefined) || []).length > 0 && <Muted small>
      {[...((pt.where as Row[] | undefined) || []), ...((pt.before as Row[] | undefined) || [])].map(x => `${x.label} ×${x.count}`).join(" · ")}</Muted>}
  </Card>;
}

/** Monthly self-check (PPCS-6): 6 questions about the last 4 weeks, 1 (never) to 7 (all the time). Your own trend, not a diagnosis. */
function SelfCheckCard({ api, g, onChange, onError, onNotice }: { api: Api; g: Row; onChange: (g: Row) => void; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const sc = g.self_check as Row | null | undefined;
  const [open, setOpen] = useState(false); const [ans, setAns] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  if (!sc) return null;
  const qs = sc.questions as string[]; const scale = sc.scale as string[]; const hist = (sc.history as Row[]) || [];
  const save = () => void api<Row>(`/discipline/goals/${g.id}/self-check`, "POST", { answers: ans }).then(x => {
    onChange(x); setOpen(false); setAns([0, 0, 0, 0, 0, 0]); onNotice(`Self-check saved: ${ans.reduce((a, b) => a + b, 0)} of 42. Lower is better.`);
  }).catch(e => onError(msg(e)));
  const removeLast = () => sc.last && Alert.alert("Delete this self-check?", `${sc.last.date} · score ${sc.last.total}`, [{ text: "Keep", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void api(`/discipline/self-checks/${sc.last.id}`, "DELETE")
      .then(() => api<Row>("/discipline")).then(d => { const x = (d.goals as Row[]).find(y => y.id === g.id); if (x) onChange(x); }).catch(e => onError(msg(e))) }]);
  return <Card style={{ gap: 8, borderColor: sc.due ? TINT : C.line }}>
    <Kicker>{`🧪 MONTHLY SELF-CHECK${sc.last ? ` · LAST ${sc.last.total}/42` : ""}`}</Kicker>
    <Muted small>{sc.about}</Muted>
    {hist.length > 1 && <Bars height={80} data={hist.map(h => ({ label: String(h.date).slice(5), value: Number(h.total), color: TINT }))}/>}
    {sc.trend && <Text style={{ color: C.text, lineHeight: 21 }}>{sc.trend}</Text>}
    {!open ? <Line>
      <Btn kind={sc.due ? "primary" : "outline"} title={sc.due ? "Take it now (1 min)" : `Next one from ${sc.next_on}`} onPress={() => setOpen(true)} style={{ flex: 1 }}/>
      {sc.last && <Btn kind="link" title="Delete last" onPress={removeLast}/>}
    </Line> : <View style={{ gap: 10 }}>
      <Muted small>{`In the last 4 weeks… 1 = ${scale[0]}, 4 = ${scale[3]}, 7 = ${scale[6]}`}</Muted>
      {qs.map((q, i) => <View key={q} style={{ gap: 4 }}>
        <Text style={{ color: C.text, lineHeight: 20 }}>{`${i + 1}. ${q}`}</Text>
        <View style={{ flexDirection: "row", gap: 4 }}>{[1, 2, 3, 4, 5, 6, 7].map(n => <View key={n} style={{ flex: 1 }}>
          <Pill label={String(n)} on={ans[i] === n} onPress={() => setAns(a => a.map((x, j) => (j === i ? n : x)))}/></View>)}</View>
        {ans[i] > 0 && <Muted small>{scale[ans[i] - 1]}</Muted>}
      </View>)}
      <Line><Btn kind="link" title="Cancel" onPress={() => setOpen(false)}/><View style={{ flex: 1 }}/>
        <Btn title={ans.every(x => x > 0) ? `Save · ${ans.reduce((a, b) => a + b, 0)}/42` : `${ans.filter(x => x > 0).length} of 6 answered`} onPress={() => { if (ans.every(x => x > 0)) save(); }}/></Line>
    </View>}
  </Card>;
}

/** Is the adult-site filter (Private DNS) on? Read on the phone; plus the Strict Mode reminder switch. */
function FilterCard({ b, f, onWatch }: { b: Row; f: FilterStatus | null; onWatch: (on: boolean) => void }) {
  const open = () => { try { if (Shield?.openNetworkSettings) { Shield.openNetworkSettings(); return; } } catch { /* fall back */ }
    void Linking.sendIntent("android.settings.WIRELESS_SETTINGS").catch(() => Linking.openSettings()); };
  const color = !f ? C.line : f.on ? C.green : C.amber;
  return <Card style={{ gap: 6, borderColor: color }}>
    <Kicker>{!f ? "🛡 ADULT-SITE FILTER" : f.on ? `🛡 FILTER ON · ${f.filter.toUpperCase()}` : f.active && f.host ? "⚠️ PRIVATE DNS ISN'T A FAMILY FILTER" : "⚠️ ADULT-SITE FILTER IS OFF"}</Kicker>
    {f && !f.on && <Text style={{ color: C.text, lineHeight: 21 }}>{f.host ? `Your Private DNS is ${f.host}, which doesn't block adult sites. Switch to one of these:` : "Turn it on once and it filters adult sites in every app and browser on the phone:"}</Text>}
    {f?.on && <Muted small>Adult sites are filtered for the whole phone. Shield's own list (720,000 sites) is the backup inside browsers.</Muted>}
    <Text style={{ color: C.text, lineHeight: 21 }}>{b.dns_how}</Text>
    {(b.dns as Row[]).map(d => <View key={d.host} style={{ padding: 10, borderRadius: 12, backgroundColor: f?.host === d.host ? C.green + "22" : C.panel2 }}>
      <Text style={{ color: C.muted, fontSize: 11, fontWeight: "800" }}>{`${d.name}${f?.host === d.host ? " · IN USE" : ""}`}</Text>
      <Text selectable style={{ color: TINT, fontWeight: "800" }}>{d.host}</Text>{d.note ? <Muted small>{d.note}</Muted> : null}</View>)}
    <Btn kind="outline" title="Open network settings" onPress={open}/>
    <Muted small>Long-press a hostname to copy it.</Muted>
    {!!Shield?.setFilterWatch && f && <Line style={{ paddingTop: 4 }}>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>Remind me during Strict Mode</Text>
        <Muted small>{`If the filter is switched off while Strict Mode is on, a reminder screen opens (at most every 30 min).${f.offToday ? ` Today: ${f.offToday}×.` : ""}`}</Muted></View>
      <Switch value={f.watch} onValueChange={onWatch}/>
    </Line>}
  </Card>;
}

function PlansCard({ api, g, data, onChange, onError, onNotice }: { api: Api; g: Row; data: Row; onChange: (g: Row) => void; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const [plans, setPlans] = useState<Record<string, string>>({ ...(g.plans as Record<string, string>) });
  const top = (g.triggers_30d as Row[]).map(t => String(t.trigger));
  const keys = [...top, ...Object.keys(data.triggers as Record<string, string>).filter(k => !top.includes(k))];
  const save = () => void api<Row>(`/discipline/goals/${g.id}/plans`, "PUT", { plans }).then(x => { onChange(x); onNotice("Plans saved. They show first when that trigger hits."); })
    .catch(e => onError(msg(e)));
  return <Card style={{ gap: 8 }}>
    <Kicker>🧩 IF-THEN PLANS</Kicker>
    <Muted small>Decide now what you'll do when each trigger hits. People who plan like this follow through far more often. Your most common triggers are first.</Muted>
    {keys.map(k => <View key={k} style={{ gap: 2 }}>
      <Text style={{ color: C.muted, fontSize: 12, fontWeight: "800" }}>{`IF ${String((data.triggers as Record<string, string>)[k]).toUpperCase()} → THEN I…`}</Text>
      <Field value={plans[k] || ""} onChangeText={v => setPlans(p => ({ ...p, [k]: v.slice(0, 68) }))} placeholder="e.g. put the phone outside and read 10 pages"/>
    </View>)}
    <Btn title="Save plans" onPress={save}/>
  </Card>;
}

function GoalCard({ api, g, data, onChange, onError, onNotice, sosAt = 0, filterOn }: { api: Api; g: Row; data: Row; onChange: (g: Row) => void; onError: (m: string) => void;
  onNotice: (m: string) => void; sosAt?: number; filterOn?: boolean }) {
  const [tab, setTab] = useState<"today" | "insights" | "plan">("today");
  const [mode, setMode] = useState<"" | "urge" | "reset">(""); const [trigger, setTrigger] = useState<string>(""); const [intensity, setIntensity] = useState<number>(3);
  const [reply, setReply] = useState<Row | null>(null); const [timer, setTimer] = useState<number>(0); const [note, setNote] = useState<string>("");
  const [sos, setSos] = useState(false);
  const [place, setPlace] = useState<string>(""); const [cue, setCue] = useState<string>("");
  useEffect(() => { if (sosAt && Date.now() - sosAt < 60_000) setSos(true); }, [sosAt]);    // 🆘 on the home-screen widget
  const takePlan = (idea: Row) => void api<Row>(`/discipline/goals/${g.id}/plans`, "PUT", { plans: { ...(g.plans as Record<string, string>), [idea.trigger]: idea.text } })
    .then(x => { onChange(x); setReply(r => (r ? { ...r, plan_idea: undefined } : r)); onNotice("Saved. This plan shows first when that trigger hits."); }).catch(e => onError(msg(e)));
  const refresh = () => void api<Row>("/discipline").then(d => { const x = (d.goals as Row[]).find(y => y.id === g.id); if (x) onChange(x); }).catch(e => onError(msg(e)));
  const send = (kind: string, extra: Row = {}) => void api<Row>(`/discipline/goals/${g.id}/checkin`, "POST", { kind, ...extra }).then(r => {
    setReply(r); onChange(r.goal); setMode(""); setNote(""); setPlace(""); setCue(""); if (r.timer_minutes) setTimer(r.timer_minutes);
  }).catch(e => onError(msg(e)));
  const handled = (stayed: boolean, action?: string) => {
    const ev = (g.recent as Row[])[0]; if (!ev) return;
    void api(`/discipline/events/${ev.id}`, "PATCH", { stayed, action }).then(() => { setReply(null); setTimer(0);
      onNotice(stayed ? "Urge handled. Well done 💪" : "Thanks for being honest. Try again; you've got this."); refresh(); }).catch(e => onError(msg(e)));
  };
  const rk = g.rank as Row; const wk = g.week as Row;
  const share = `Self-control update: ${g.streak_days} days strong (best ${g.best_streak}). This week: ${wk.clean_days}/7 good days`
    + `${wk.urges ? `, ${wk.handled} of ${wk.urges} tough moments handled` : ""}. Rank: ${rk.icon} ${rk.name}.`;
  return <View style={{ gap: 10 }}>
    <Hero kicker={`${rk.icon} ${String(rk.name).toUpperCase()} · ${String(g.label).toUpperCase()}`} title={`${g.streak_days}`} accent={g.streak_days === 1 ? "day" : "days"} color={TINT}
      sub={`Best ${g.best_streak} · ${g.clean_days_total} good days · ${g.xp} XP${g.resets ? ` · restarted ${g.resets}×` : ""}`}
      right={<Ring value={rk.next_at ? Math.min(100, (g.streak_days - rk.since) / (rk.next_at - rk.since) * 100) : 100} size={88} color={TINT}
        label={rk.next ? `${rk.days_to_next}d` : "🏆"} sub={rk.next ? `TO ${String(rk.next).toUpperCase()}` : "TOP RANK"}/>}>
      {!g.checked_in_today && <Muted small>No check-in yet today.</Muted>}
    </Hero>
    <TouchableOpacity onPress={() => setSos(true)} accessibilityLabel="SOS urge help" style={{ backgroundColor: C.red, borderRadius: 18, padding: 16, alignItems: "center" }}>
      <Text style={{ color: "#fff", fontWeight: "900", fontSize: 18 }}>🆘 SOS: urge right now</Text>
      <Text style={{ color: "#fff", opacity: 0.85, fontSize: 12 }}>90 seconds of help: breathe, your why, lock apps</Text>
    </TouchableOpacity>
    <View style={{ flexDirection: "row", gap: 6 }}>{([["today", "Today"], ["insights", "Insights"], ["plan", "Plan & tools"]] as const).map(([k, l]) =>
      <View key={k} style={{ flex: 1 }}><Pill label={l} on={tab === k} onPress={() => setTab(k)}/></View>)}</View>
    {tab === "today" && <>
      <RiskCard g={g}/>
      {(g.self_check as Row | null)?.due && <TouchableOpacity onPress={() => setTab("insights")} style={{ padding: 12, borderRadius: 14, backgroundColor: TINT + "22" }}>
        <Text style={{ color: C.text, fontWeight: "800" }}>🧪 Your monthly self-check is due (1 min) ›</Text></TouchableOpacity>}
      <MissionCard api={api} g={g} onChange={onChange} onError={onError} onNotice={onNotice} filterOn={filterOn}/>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Btn title="😊 I'm doing well" onPress={() => send("ok")} style={{ flexGrow: 1 }}/>
        <Btn kind="outline" title="🌊 I'm having an urge" onPress={() => { setMode("urge"); setReply(null); }} style={{ flexGrow: 1 }}/>
        <Btn kind="outline" title="✨ I need motivation" onPress={() => send("motivation")} style={{ flexGrow: 1 }}/>
        <Btn kind="outline" title="↺ I want to reset" onPress={() => { setMode("reset"); setReply(null); }} style={{ flexGrow: 1 }}/>
      </View>
      {mode !== "" && <Card style={{ gap: 8 }}>
        <Kicker>{mode === "urge" ? "WHAT'S GOING ON?" : "NO GUILT. WHAT HAPPENED JUST BEFORE?"}</Kicker>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{Object.entries(data.triggers as Record<string, string>).map(([k, l]) =>
          <Pill key={k} label={l} on={trigger === k} onPress={() => setTrigger(t => t === k ? "" : k)}/>)}</View>
        {mode === "urge" && <><Muted small>How strong? (1 = mild, 5 = very strong)</Muted>
          <Line>{[1, 2, 3, 4, 5].map(n => <Pill key={n} label={String(n)} on={intensity === n} onPress={() => setIntensity(n)}/>)}</Line></>}
        {mode === "reset" && data.places && <><Muted small>Where were you?</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{Object.entries(data.places as Record<string, string>).map(([k, l]) =>
            <Pill key={k} label={l} on={place === k} onPress={() => setPlace(x => x === k ? "" : k)}/>)}</View></>}
        {mode === "reset" && data.cues && <><Muted small>What happened just before?</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{Object.entries(data.cues as Record<string, string>).map(([k, l]) =>
            <Pill key={k} label={l} on={cue === k} onPress={() => setCue(x => x === k ? "" : k)}/>)}</View></>}
        <Field value={note} onChangeText={setNote} placeholder={mode === "reset" ? "What will you do differently next time?" : "Optional note for your trigger journal"} multiline/>
        <Line><Btn kind="link" title="Cancel" onPress={() => setMode("")}/><View style={{ flex: 1 }}/>
          <Btn title={mode === "urge" ? "Help me now" : "Restart my streak"} onPress={() => send(mode, { trigger: trigger || undefined, intensity: mode === "urge" ? intensity : undefined,
            note: note.trim() || undefined, place: mode === "reset" && place ? place : undefined, cue: mode === "reset" && cue ? cue : undefined })}/></Line>
      </Card>}
      {reply && <Card style={{ borderColor: TINT, gap: 8 }}>
        <Text style={{ color: C.text, fontSize: 16, lineHeight: 23 }}>{reply.message}</Text>
        {reply.your_why && <Text style={{ color: TINT, fontWeight: "800" }}>{`Your why: ${reply.your_why}`}</Text>}
        {reply.plan_idea && <View style={{ padding: 12, borderRadius: 14, backgroundColor: TINT + "22", gap: 6 }}>
          <Text style={{ color: C.muted, fontSize: 11, fontWeight: "800" }}>TURN THIS INTO A PLAN</Text>
          <Text style={{ color: C.text, lineHeight: 21 }}>{`If ${String(reply.plan_idea.trigger_label).toLowerCase()} → then I ${reply.plan_idea.text}.`}</Text>
          <Btn title="Make it my plan" onPress={() => takePlan(reply.plan_idea as Row)}/></View>}
        {(reply.suggestions as string[] | undefined)?.length ? <><Kicker>PICK ONE, DO IT NOW</Kicker>
          {(reply.suggestions as string[]).map(s => <TouchableOpacity key={s} onPress={() => reply.kind === "urge" ? handled(true, s) : setReply(null)}
            style={{ padding: 10, borderRadius: 12, backgroundColor: s.startsWith("Your plan") ? TINT + "33" : C.panel2 }}><Text style={{ color: C.text }}>{`→ ${s}`}</Text></TouchableOpacity>)}</> : null}
        {reply.kind === "urge" && <Line><Btn kind="outline" title="It passed ✓" onPress={() => handled(true)} style={{ flex: 1 }}/>
          <Btn kind="outline" title="🔒 Lock 30 min" onPress={() => lockNow(30, onNotice, onError)}/><Btn kind="link" title="I slipped" onPress={() => { handled(false); setMode("reset"); }}/></Line>}
        {reply.kind !== "ok" && <Muted small>{reply.support}</Muted>}
        {!timer && <Btn kind="link" title="Close" onPress={() => setReply(null)}/>}
      </Card>}
      {timer > 0 && <RideItOut minutes={timer} onEnd={() => setTimer(0)}/>}
    </>}
    {tab === "insights" && <>
      <SelfCheckCard api={api} g={g} onChange={onChange} onError={onError} onNotice={onNotice}/>
      <CalendarCard g={g}/>
      <PatternsCard g={g}/>
      {(g.insights as string[]).length > 0 && <Card><Kicker>INSIGHTS</Kicker>{(g.insights as string[]).map((t, i) => <Text key={i} style={{ color: C.text, lineHeight: 21 }}>{`• ${t}`}</Text>)}</Card>}
      {(g.triggers_30d as Row[]).length > 0 && <Card><Kicker>TRIGGERS · LAST 30 DAYS</Kicker>{(g.triggers_30d as Row[]).map(t => <Line key={t.trigger}>
        <Text style={{ color: C.text, flex: 1 }}>{t.label}</Text>
        <View style={{ width: 110, height: 8, borderRadius: 4, backgroundColor: C.line }}><View style={{ width: Math.min(110, t.count * 18), height: 8, borderRadius: 4, backgroundColor: TINT }}/></View>
        <Text style={{ color: C.muted, width: 26, textAlign: "right" }}>{t.count}</Text></Line>)}</Card>}
      <Card><Kicker>MILESTONES</Kicker><View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(g.milestones as Row[]).map(m =>
        <View key={m.days} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: m.reached ? TINT + "44" : C.panel2 }}>
          <Text style={{ color: m.reached ? C.text : C.muted, fontWeight: "800" }}>{`${m.reached ? "★" : "○"} ${m.days}d`}</Text></View>)}</View></Card>
      {(g.recent as Row[]).length > 0 && <Card><Kicker>TRIGGER JOURNAL</Kicker>{(g.recent as Row[]).slice(0, 10).map(e => <View key={e.id} style={{ paddingVertical: 4 }}>
        <Text style={{ color: C.text }}>{`${e.date} ${String(e.hour).padStart(2, "0")}:00 · ${({ ok: "Doing well", urge: "Urge", motivation: "Motivation", reset: "Reset" } as Row)[e.kind]}`
          + `${e.trigger ? ` · ${data.triggers[e.trigger] || e.trigger}` : ""}${e.stayed === true ? " · handled ✓" : e.stayed === false ? " · slipped" : ""}`
          + `${e.place ? ` · ${(data.places || {})[e.place] || e.place}` : ""}${e.cue ? ` · after ${String((data.cues || {})[e.cue] || e.cue).toLowerCase()}` : ""}`}</Text>
        {e.action && <Muted small>{`→ ${e.action}`}</Muted>}{e.note && <Muted small>{e.note}</Muted>}</View>)}</Card>}
    </>}
    {tab === "plan" && <>
      <PlansCard api={api} g={g} data={data} onChange={onChange} onError={onError} onNotice={onNotice}/>
      <Card><Kicker>MY REPLACEMENTS</Kicker><Text style={{ color: C.text }}>{(g.replacements as string[]).join(" · ")}</Text></Card>
      <Card style={{ gap: 6 }}><Kicker>🔒 LOCK APPS NOW</Kicker>
        <Muted small>Blocks every Shield list right away. Use it when you're bored in bed or the evening feels risky.</Muted>
        <Line>{[30, 60, 120].map(m => <Btn key={m} kind="outline" title={`${m < 60 ? m + " min" : m / 60 + " h"}`} onPress={() => lockNow(m, onNotice, onError)} style={{ flex: 1 }}/>)}</Line>
      </Card>
      <ShareWeekCard text={share} onError={onError}/>
      <Btn kind="link" title="Remove this commitment" onPress={() => Alert.alert("Remove this commitment?", "Its streak and check-ins will be deleted.", [{ text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: () => void api(`/discipline/goals/${g.id}`, "DELETE").then(() => onChange({ ...g, _deleted: true })).catch(e => onError(msg(e))) }])}/>
    </>}
    {sos && <SosMode api={api} g={g} onError={onError} onNotice={onNotice} onClose={changed => { setSos(false); if (changed) refresh(); }}
      onSlip={() => { setTab("today"); setMode("reset"); }}/>}
  </View>;
}

export function DisciplineScreen({ api, onError, onNotice, sosAt = 0 }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; sosAt?: number }) {
  const [data, setData] = useState<Row | null>(null); const [adding, setAdding] = useState(false); const [sel, setSel] = useState<string>("");
  const load = useCallback(() => { api<Row>("/discipline").then(d => { setData(d); setSel(s => s || d.goals[0]?.id || ""); }).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  const [filter, setFilter] = useState<FilterStatus | null>(filterStatus());
  useEffect(() => { const sub = AppState.addEventListener("change", st => { if (st === "active") setFilter(filterStatus()); }); return () => sub.remove(); }, []);
  if (!data) return <Screen><Empty>Loading…</Empty></Screen>;
  const goals = data.goals as Row[]; const g = goals.find(x => x.id === sel) || goals[0];
  const onChange = (x: Row) => { if (x._deleted) { setSel(""); load(); return; } setData(d => d && ({ ...d, goals: (d.goals as Row[]).map(y => y.id === x.id ? x : y) })); };
  const b = data.blocking as Row;
  return <Screen onRefresh={load}>
    <Muted small>{`🔒 ${data.privacy}`}</Muted>
    {goals.length > 1 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{goals.map(x => <Pill key={x.id} label={x.label} on={x.id === g?.id} onPress={() => setSel(x.id)}/>)}</View>}
    {g && !adding ? <GoalCard key={g.id} api={api} g={g} data={data} onChange={onChange} onError={onError} onNotice={onNotice} sosAt={sosAt} filterOn={!!filter?.on}/>
      : <NewGoal api={api} data={data} onDone={() => { setAdding(false); setSel(""); load(); onNotice("Started. One day at a time 💜"); }} onError={onError}/>}
    {g && <Btn kind="outline" title={adding ? "Cancel" : "＋ Another commitment"} onPress={() => setAdding(a => !a)}/>}
    <FilterCard b={b} f={filter} onWatch={on => setFilter(setFilterWatch(on) ?? filter)}/>
    <Card style={{ gap: 6 }}><Kicker>BLOCK APPS</Kicker><Text style={{ color: C.text }}>{b.shield}</Text></Card>
    <Muted small>{data.support}</Muted>
  </Screen>;
}

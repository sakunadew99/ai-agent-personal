import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Animated, AppState, Easing, Pressable, Switch, Text, TouchableOpacity, View } from "react-native";

import type { ApiRecord as Row } from "../api";
import { Bars, StatTile, TileRow } from "../charts";
import { msg } from "../errors";
import { isoDate } from "../pickers";
import { heartRateBetween, hrvBetween } from "../health/health-connect";
import {
  canCheck, canMeditate, clearPending, clearSitResult, DEFAULT_SETUP, loadPending, loadSetup, newSitId, openCheck, PACES, pauseSit, planFor,
  PRACTICES, previewBell, saveSetup, savePending, sitResult, sitStatus, startSit, stepAt, stepsFor, stopSit, takeCheckResult,
  type Before, type Bell, type CheckResult, type Noise, type Pace, type Pending, type Practice, type Setup, type SitResult, type SitStatus,
} from "../meditation";
import { NOISES } from "../sound";
import { Btn, C, Card, chip, Empty, H2, Kicker, Muted, Screen } from "../ui";
import { Switcher } from "./LifeOs2Screens";

/**
 * Meditation timer: silent sits, a breath pacer, breath counting, body scan and loving-kindness, with bells that ring
 * with the screen off, haptic-only cues, a before/after check (mood, stress, heart rate) and an optional eyes-closed
 * check with the camera (on the phone). Progress: streaks, minutes, a 13-minutes-a-day program and your own averages.
 * Plain code, private: never sent to AI.
 */
type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type P = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void };

const TABS = ["sit", "progress"] as const;
const TAB_LABELS = { sit: "🧘 Sit", progress: "📈 Progress" };
const MINUTES = [5, 10, 13, 20, 30, 0];
const EVERY = [0, 2, 5, 10];
const WARMUP = [0, 10, 30];
const BELLS: Record<Bell, string> = { bowl: "🥣 Singing bowl", bell: "🔔 Temple bell", wood: "🪵 Wood block" };
const FACES = ["", "😞", "🙁", "😐", "🙂", "😄"];
const STRESS = ["", "😌 1", "🙂 2", "😐 3", "😣 4", "😫 5"];
const sleep = (ms: number) => new Promise<null>(r => setTimeout(() => r(null), ms));
const quick = <T,>(p: Promise<T>) => Promise.race([p, sleep(2500)]) as Promise<T | null>;
const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.round(s)) % 60).padStart(2, "0")}`;

export function MeditationScreen(p: P) {
  return <Switcher options={TABS} labels={TAB_LABELS} render={t => (t === "sit" ? <Sit {...p}/> : <Progress {...p}/>)}/>;
}

// ------------------------------------------------------------------ small pickers
function Scale({ value, onChange, labels }: { value?: number; onChange: (v: number | undefined) => void; labels: string[] }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
    {[1, 2, 3, 4, 5].map(v => <TouchableOpacity key={v} style={chip(value === v)} onPress={() => onChange(value === v ? undefined : v)}>
      <Text style={{ color: value === v ? C.green : C.text, fontSize: 16 }}>{labels[v]}</Text></TouchableOpacity>)}
  </View>;
}

function Pick<T extends string | number>({ options, value, onChange, label }: { options: readonly T[]; value: T; onChange: (v: T) => void; label: (v: T) => string }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
    {options.map(o => <TouchableOpacity key={String(o)} style={chip(o === value)} onPress={() => onChange(o)}>
      <Text style={{ color: o === value ? C.green : C.text }}>{label(o)}</Text></TouchableOpacity>)}
  </View>;
}

function Toggle({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 10, opacity: disabled ? 0.5 : 1 }}>
    <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "700" }}>{label}</Text>{!!hint && <Muted small>{hint}</Muted>}</View>
    <Switch value={value} onValueChange={onChange} disabled={disabled}/>
  </View>;
}

// ------------------------------------------------------------------ breath pacer (follows the native clock)
function Pacer({ pace, anchor, paused }: { pace: Pace; anchor: number; paused: boolean }) {
  const scale = useRef(new Animated.Value(0.55)).current;
  const [word, setWord] = useState("");
  const seg = useRef(-1);
  useEffect(() => {
    const pat = PACES[pace].pattern;
    const cycle = pat.reduce((a, b) => a + b, 0) * 1000;
    const timer = setInterval(() => {
      if (paused || !anchor) { scale.stopAnimation(); seg.current = -1; return; }
      const pos = (Date.now() - anchor) % cycle;
      let start = 0, i = 0;
      while (i < 4 && pos >= start + pat[i] * 1000) { start += pat[i] * 1000; i++; }
      const n = Math.floor((Date.now() - anchor) / cycle) * 4 + i;
      if (n === seg.current || i > 3) return;
      seg.current = n;
      setWord(PACES[pace].words[i]);
      const left = start + pat[i] * 1000 - pos;
      if (i === 0 || i === 2) Animated.timing(scale, { toValue: i === 0 ? 1 : 0.55, duration: left, easing: Easing.inOut(Easing.sin), useNativeDriver: true }).start();
    }, 100);
    return () => clearInterval(timer);
  }, [pace, anchor, paused, scale]);
  return <View style={{ alignItems: "center", justifyContent: "center", height: 260 }}>
    <Animated.View style={{ width: 220, height: 220, borderRadius: 110, backgroundColor: C.green, opacity: 0.25, transform: [{ scale }] }}/>
    <Text style={{ position: "absolute", color: C.text, fontSize: 20, fontWeight: "800" }}>{word}</Text>
  </View>;
}

// ------------------------------------------------------------------ breath counting
type Count = { count: number; rounds: number; resets: number; miscounts: number; flash: string };
const NO_COUNT: Count = { count: 0, rounds: 0, resets: 0, miscounts: 0, flash: "" };
function Counter({ value, onChange }: { value: Count; onChange: (c: Count) => void }) {
  const tap = () => onChange(value.count >= 8 ? { ...value, count: 0, miscounts: value.miscounts + 1, flash: "Past 8: start again at 1" } : { ...value, count: value.count + 1, flash: "·" });
  const nine = () => onChange(value.count === 8 ? { ...value, count: 0, rounds: value.rounds + 1, flash: "✓ 9" } : { ...value, count: 0, miscounts: value.miscounts + 1, flash: "That wasn't 9: start again at 1" });
  return <View style={{ gap: 12 }}>
    <Pressable onPress={tap} onLongPress={nine} delayLongPress={600}
      style={({ pressed }) => ({ height: 220, borderRadius: 28, backgroundColor: pressed ? C.panel2 : C.panel, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center", padding: 20 })}>
      <Text style={{ color: C.text, fontSize: 18, fontWeight: "800", textAlign: "center" }}>Tap on each out-breath{"\n"}Hold on the 9th</Text>
      <Text style={{ color: C.green, fontSize: 22, marginTop: 10 }}>{value.flash}</Text>
    </Pressable>
    <Btn kind="outline" title="I lost count" onPress={() => onChange({ ...value, count: 0, resets: value.resets + 1, flash: "Back to 1. Noticing is the practice." })}/>
    <Muted small>Rounds of 9: {value.rounds} · lost count: {value.resets} · miscounts: {value.miscounts}</Muted>
  </View>;
}

// ------------------------------------------------------------------ the sit
type Stage = "setup" | "running" | "after";
type After = { mood?: number; stress?: number; hr?: number; hrv?: number; finger?: boolean; bandHr?: number | null };

function Sit({ api, onError, onNotice }: P) {
  const [stage, setStage] = useState<Stage>("setup");
  const [setup, setSetupState] = useState<Setup>(DEFAULT_SETUP);
  const [before, setBefore] = useState<Before>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [st, setSt] = useState<{ sit: SitStatus | null; paused: boolean }>({ sit: null, paused: false });
  const [result, setResult] = useState<SitResult | null>(null);
  const [eyes, setEyes] = useState<CheckResult | null>(null);
  const [after, setAfter] = useState<After>({});
  const [count, setCount] = useState<Count>(NO_COUNT);
  const [anchor, setAnchor] = useState(0);
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<Pending | null>(null);
  pendingRef.current = pending;
  const stageRef = useRef<Stage>("setup");
  stageRef.current = stage;
  const startedRef = useRef(0);     // the sounds service takes a moment to start: don't give up on a sit too early

  const setSetup = (patch: Partial<Setup>) => setSetupState(s => { const n = { ...s, ...patch }; void saveSetup(n); return n; });

  const finishToAfter = useCallback(async (r: SitResult) => {
    setResult(r);
    setStage("after");
    const end = new Date(r.ended_at);
    const bandHr = await quick(heartRateBetween(new Date(r.ended_at - 5 * 60_000), new Date(r.ended_at + 2 * 60_000)));
    const bandHrv = await quick(hrvBetween(end, new Date(r.ended_at + 60 * 60_000)));
    setAfter(a => ({ ...a, bandHr, ...(a.finger ? {} : { hr: bandHr ?? undefined, hrv: bandHrv ?? undefined }) }));
  }, []);

  const onCheck = useCallback((c: CheckResult) => {
    if (c.mode === "pulse") {
      if (!c.valid || !c.bpm) { onError("The pulse wasn't steady enough. Rest your hand, cover the camera and flash fully, keep still, and try again."); return; }
      const v = { hr: c.bpm, hrv: c.rmssd, finger: true };
      if (c.context === "after") setAfter(a => ({ ...a, ...v })); else setBefore(b => ({ ...b, ...v }));
      onNotice(`❤️ ${c.bpm} bpm (${c.quality} signal)`);
    } else if (c.mode === "meditate" && (!pendingRef.current || c.id === pendingRef.current.id)) setEyes(c);
  }, [onError, onNotice]);

  const sync = useCallback(async () => {
    const c = takeCheckResult();
    if (c) onCheck(c);
    const now = sitStatus();
    setSt(now);
    if (now.sit) {
      if (!pendingRef.current) setPending(await loadPending());
      if (stageRef.current !== "after") setStage("running");
      if (now.sit.phase === "practice" && !now.paused) {
        const a = Date.now() - now.sit.elapsed * 1000;
        setAnchor(prev => (Math.abs(prev - a) > 1500 ? a : prev));
      } else setAnchor(0);
      return;
    }
    const r = sitResult();
    if (r) {
      if (!pendingRef.current) setPending(await loadPending());
      if (stageRef.current !== "after") { stageRef.current = "after"; void finishToAfter(r); }
    } else if (stageRef.current === "running" && Date.now() - startedRef.current > 4000) setStage("setup");
  }, [onCheck, finishToAfter]);

  useEffect(() => {
    void loadSetup().then(setSetupState);
    void sync();
    const sub = AppState.addEventListener("change", s => { if (s === "active") void sync(); });
    return () => sub.remove();
  }, [sync]);
  useEffect(() => {
    if (stage !== "running") return;
    const t = setInterval(() => void sync(), 1000);
    return () => clearInterval(t);
  }, [stage, sync]);

  const start = async () => {
    if (!canMeditate()) { onError("The meditation timer needs the newest Sakuna APK."); return; }
    setBusy(true);
    try {
      const id = newSitId();
      const b: Before = { ...before };
      if (!b.finger) {
        const now = new Date();
        const hr = await quick(heartRateBetween(new Date(now.getTime() - 15 * 60_000), now));
        const hrv = await quick(hrvBetween(new Date(now.getTime() - 2 * 3600_000), now));
        if (hr) b.hr = hr;
        if (hrv) b.hrv = hrv;
      }
      const r = startSit(planFor(setup, id));
      if (r) { onError(r); return; }
      startedRef.current = Date.now();
      const p: Pending = { id, setup, before: b, startedAt: Date.now() };
      setPending(p); pendingRef.current = p; await savePending(p);
      setCount(NO_COUNT); setEyes(null); setAfter({}); setResult(null);
      setStage("running");
      if (setup.eyes && setup.practice !== "counting") {
        const endsAt = setup.minutes ? Date.now() + (setup.warmup + setup.minutes * 60) * 1000 : 0;
        const why = await openCheck("meditate", { id, endsAt, nudge: setup.nudge });
        if (why) onError(`Eyes check: ${why}`);
      }
    } finally { setBusy(false); }
  };

  const stop = () => Alert.alert("End the sit now?", "What you've practised so far is kept.", [
    { text: "Keep going", style: "cancel" }, { text: "End", style: "destructive", onPress: () => { stopSit(); setTimeout(() => void sync(), 600); } }]);

  const save = async () => {
    if (!result) return;
    const pend = pending;
    const s = pend?.setup ?? setup;
    const b = pend?.before ?? {};
    const finger = !!(b.finger && after.finger);
    const body = {
      practice: s.practice, pace: s.practice === "pacer" ? s.pace : null,
      started_at: new Date(result.started_at).toISOString(), ended_at: new Date(Math.max(result.ended_at, result.started_at + result.seconds * 1000)).toISOString(),
      planned_s: result.planned >= 60 ? result.planned : null, seconds: result.seconds, completed: result.completed,
      mood_before: b.mood ?? null, stress_before: b.stress ?? null, mood_after: after.mood ?? null, stress_after: after.stress ?? null,
      hr_before: finger ? b.hr : b.finger ? null : b.hr ?? null, hr_after: finger ? after.hr : after.finger ? null : after.hr ?? null,
      hr_source: finger ? "finger" : (b.hr && !b.finger) || (after.hr && !after.finger) ? "band" : null,
      hrv_before: b.hrv ?? null, hrv_after: after.hrv ?? null,
      ...(s.practice === "counting" ? { breaths: count.rounds, resets: count.resets, miscounts: count.miscounts } : {}),
      ...(eyes?.valid ? { eyes_closed_pct: eyes.eyes_closed_pct ?? null, nods: eyes.nods ?? null } : {}),
    };
    if (b.finger !== after.finger) { body.hrv_before = null; body.hrv_after = null; }   // don't compare a finger reading with the band's
    setBusy(true);
    try {
      await api("/meditation/sessions", "POST", body);
      clearSitResult(); await clearPending();
      onNotice(`🧘 Saved: ${Math.round(result.seconds / 60)} min${result.completed ? "" : " (ended early)"}`);
      setStage("setup"); setResult(null); setPending(null); setBefore({}); setAfter({}); setEyes(null); setCount(NO_COUNT);
    } catch (e) { onError(msg(e)); } finally { setBusy(false); }
  };

  const discard = () => Alert.alert("Don't save this sit?", "It won't count towards your streak.", [
    { text: "Keep it", style: "cancel" },
    { text: "Don't save", style: "destructive", onPress: async () => { clearSitResult(); await clearPending(); setStage("setup"); setResult(null); setPending(null); setBefore({}); } }]);

  // ----- running
  if (stage === "running") {
    const s = pending?.setup ?? setup;
    const sit = st.sit;
    const phase = sit?.phase ?? "warmup";
    const left = sit ? (sit.seconds ? sit.seconds - sit.elapsed : sit.elapsed) : 0;
    const steps = stepsFor(s.practice);
    return <Screen>
      <Card accent>
        <Kicker>{PRACTICES[s.practice].label}{s.practice === "pacer" ? ` · ${PACES[s.pace].label}` : ""}</Kicker>
        <Text style={{ color: C.text, fontSize: 56, fontWeight: "800", textAlign: "center", marginVertical: 6 }}>
          {phase === "warmup" ? mmss(sit?.warmup_left ?? 0) : mmss(left)}</Text>
        <Muted>{st.paused ? "⏸ Paused" : phase === "warmup" ? "Settling in. The bell rings to start." : phase === "closing" ? "🔔 Closing bell…"
          : sit?.seconds ? "Remaining · bells ring with the screen off" : "Open-ended · stop when you're ready"}</Muted>
      </Card>
      {s.practice === "pacer" && <Card><Pacer pace={s.pace} anchor={anchor} paused={st.paused || phase !== "practice"}/>
        <Muted small>With eyes closed, follow the soft tone: it rises as you breathe in and falls as you breathe out.</Muted></Card>}
      {s.practice === "counting" && <Card><Counter value={count} onChange={setCount}/></Card>}
      {steps.length > 0 && sit && <Card><Kicker>Step {stepAt(s.practice, sit.elapsed, sit.seconds) + 1} of {steps.length}</Kicker>
        <Text style={{ color: C.text, fontSize: 20, lineHeight: 28 }}>{steps[stepAt(s.practice, sit.elapsed, sit.seconds)]}</Text>
        <Muted small>A soft bell marks each new step.</Muted></Card>}
      {s.practice === "silent" && <Card><Muted>Rest your attention on the breath. When the mind wanders, notice it and gently come back. That return is the practice.</Muted></Card>}
      {s.eyes && s.practice !== "counting" && <Btn kind="outline" title="👁 Open the eyes check again" onPress={async () => {
        const why = await openCheck("meditate", { id: pending?.id, endsAt: sit?.seconds ? Date.now() + ((sit.warmup_left) + sit.seconds - sit.elapsed) * 1000 : 0, nudge: s.nudge });
        if (why) onError(why);
      }}/>}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Btn style={{ flex: 1 }} kind="outline" title={st.paused ? "▶ Resume" : "⏸ Pause"} onPress={() => { pauseSit(); setTimeout(() => void sync(), 300); }}/>
        <Btn style={{ flex: 1 }} kind="danger" title="■ End" onPress={stop}/>
      </View>
    </Screen>;
  }

  // ----- after
  if (stage === "after" && result) {
    const b = pending?.before ?? {};
    return <Screen>
      <Card accent>
        <Kicker>{result.completed ? "Well done" : "Ended early"}</Kicker>
        <H2>🧘 {Math.round(result.seconds / 60)} min{result.seconds < 60 ? ` (${result.seconds} s)` : ""}</H2>
        {eyes?.valid && <Muted>👁 Eyes closed {eyes.eyes_closed_pct}% of the time{eyes.nods ? ` · ${eyes.nods} nod${eyes.nods === 1 ? "" : "s"}` : ""}</Muted>}
        {eyes && !eyes.valid && <Muted small>👁 The camera didn't see your face for most of the sit, so the eyes check isn't saved.</Muted>}
        {pending?.setup.practice === "counting" && <Muted>🔢 {count.rounds} rounds of 9 · lost count {count.resets}× · miscounts {count.miscounts}</Muted>}
      </Card>
      <Card>
        <Kicker>How do you feel now?</Kicker>
        <Muted small>Mood{b.mood ? ` (before: ${FACES[b.mood]})` : ""}</Muted>
        <Scale value={after.mood} onChange={v => setAfter(a => ({ ...a, mood: v }))} labels={FACES}/>
        <Muted small>Stress{b.stress ? ` (before: ${b.stress})` : ""}</Muted>
        <Scale value={after.stress} onChange={v => setAfter(a => ({ ...a, stress: v }))} labels={STRESS}/>
      </Card>
      <Card>
        <Kicker>Heart</Kicker>
        {b.finger
          ? <Muted>Before: ❤️ {b.hr} bpm (finger). {after.finger ? `After: ${after.hr} bpm.` : "Measure again the same way to compare."}</Muted>
          : <Muted>{b.hr ? `Band before: ${b.hr} bpm.` : "No band reading before the sit."} {after.bandHr ? `Band after: ${after.bandHr} bpm.` : "The band's reading may arrive later."}</Muted>}
        {canCheck() && <Btn kind="outline" title={after.finger ? "❤️ Measure again" : "❤️ Finger pulse (30 s)"} onPress={async () => {
          const why = await openCheck("pulse", { context: "after" }); if (why) onError(why);
        }}/>}
      </Card>
      <Btn title="Save" busy={busy} onPress={save}/>
      <Btn kind="link" title="Don't save" onPress={discard}/>
    </Screen>;
  }

  // ----- setup
  const cameraOk = setup.practice !== "counting";
  return <Screen>
    {!canMeditate() && <Card><Muted>The meditation timer needs the newest Sakuna APK (bells come from the phone's sound service).</Muted></Card>}
    <Card>
      <Kicker>Practice</Kicker>
      <Pick options={Object.keys(PRACTICES) as Practice[]} value={setup.practice} onChange={v => setSetup({ practice: v, minutes: (v === "body_scan" || v === "kindness") && !setup.minutes ? 13 : setup.minutes })}
        label={v => PRACTICES[v].label}/>
      <Muted small>{PRACTICES[setup.practice].about}</Muted>
      {setup.practice === "pacer" && <Pick options={Object.keys(PACES) as Pace[]} value={setup.pace} onChange={v => setSetup({ pace: v })} label={v => PACES[v].label}/>}
    </Card>
    <Card>
      <Kicker>Length</Kicker>
      <Pick options={MINUTES.filter(m => m || (setup.practice !== "body_scan" && setup.practice !== "kindness"))} value={setup.minutes}
        onChange={v => setSetup({ minutes: v })} label={v => (v ? `${v} min` : "∞ Open")}/>
      {setup.minutes === 13 && <Muted small>13 minutes a day for 8 weeks improved mood, attention and memory in beginners (small trial; not at 4 weeks). See Progress to start the program.</Muted>}
      <Kicker>Warm-up</Kicker>
      <Pick options={WARMUP} value={setup.warmup} onChange={v => setSetup({ warmup: v })} label={v => (v ? `${v} s` : "None")}/>
    </Card>
    <Card>
      <Kicker>Bells</Kicker>
      <Pick options={Object.keys(BELLS) as Bell[]} value={setup.bell} onChange={v => { setSetup({ bell: v }); previewBell(v); }} label={v => BELLS[v]}/>
      <Muted small>Tap a bell to hear it. Interval bell:</Muted>
      <Pick options={EVERY} value={setup.every} onChange={v => setSetup({ every: v })} label={v => (v ? `Every ${v} min` : "None")}/>
      <Kicker>Background sound</Kicker>
      <Pick options={["", ...NOISES.map(n => n.key)] as Noise[]} value={setup.noise} onChange={v => setSetup({ noise: v })}
        label={v => (v ? NOISES.find(n => n.key === v)?.label ?? v : "Silence")}/>
      <Toggle label="📳 Vibrate with each bell" value={setup.haptic} onChange={v => setSetup({ haptic: v })}/>
      <Toggle label="🤫 Silent: vibration only" hint="For buses and quiet rooms. No bells, tone or background sound." value={setup.silent}
        onChange={v => setSetup({ silent: v, haptic: v ? true : setup.haptic })}/>
    </Card>
    <Card>
      <Kicker>Eyes check (optional)</Kicker>
      <Toggle label="👁 Track eyes closed and nodding off" disabled={!cameraOk || !canCheck()}
        hint={!cameraOk ? "Not with breath counting: you tap the screen." : "Prop the phone up facing you. The screen goes dim; the camera runs on this phone only and only the numbers are kept."}
        value={setup.eyes && cameraOk} onChange={v => setSetup({ eyes: v })}/>
      {setup.eyes && cameraOk && <Toggle label="Gentle buzz if I nod off" value={setup.nudge} onChange={v => setSetup({ nudge: v })}/>}
    </Card>
    <Card>
      <Kicker>Before you start (optional)</Kicker>
      <Muted small>Mood</Muted>
      <Scale value={before.mood} onChange={v => setBefore(b => ({ ...b, mood: v }))} labels={FACES}/>
      <Muted small>Stress</Muted>
      <Scale value={before.stress} onChange={v => setBefore(b => ({ ...b, stress: v }))} labels={STRESS}/>
      <Muted small>{before.finger ? `❤️ ${before.hr} bpm measured with your finger.` : "Heart rate comes from your band (Health Connect) if it has a recent reading, or measure it with a fingertip on the camera."}</Muted>
      {canCheck() && <Btn kind="outline" title={before.finger ? "❤️ Measure again" : "❤️ Finger pulse first (30 s)"} onPress={async () => {
        const why = await openCheck("pulse", { context: "before" }); if (why) onError(why);
      }}/>}
    </Card>
    <Btn title={`Start ${setup.minutes ? `${setup.minutes} min` : "open-ended"} ${PRACTICES[setup.practice].label.split(" ").slice(1).join(" ").toLowerCase()}`} busy={busy} disabled={!canMeditate()} onPress={start}/>
  </Screen>;
}

// ------------------------------------------------------------------ progress
type Summary = {
  today_minutes: number; week_minutes: number; streak: number; best_streak: number; sessions: number; total_minutes: number;
  days: { day: string; minutes: number }[];
  mood: { n: number; change: number } | null; stress: { n: number; change: number } | null; heart: { n: number; change: number } | null;
  hrv: { n: number; change: number } | null; counting: { n: number; resets_per_10: number; rounds: number; trend: number[] } | null;
  eyes: { n: number; closed_pct: number; nods: number } | null;
  program: { start: string; target_minutes: number; weeks: number; total_days: number; day: number; week: number; days_done: number;
    today_minutes: number; today_done: boolean; started: boolean; finished: boolean; days_left: number } | null;
};
type SitRow = { id: string; practice: Practice; pace: Pace | null; started_at: string; minutes: number; completed: boolean; mood_before: number | null;
  mood_after: number | null; hr_before: number | null; hr_after: number | null; eyes_closed_pct: number | null };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const signed = (n: number, unit = "") => `${n > 0 ? "+" : ""}${n}${unit}`;

function Progress({ api, onError, onNotice }: P) {
  const [s, setS] = useState<Summary | null>(null);
  const [rows, setRows] = useState<SitRow[]>([]);
  const [target, setTarget] = useState(13);
  const [weeks, setWeeks] = useState(8);
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api<Summary>("/meditation/summary"), api<SitRow[]>("/meditation/sessions?limit=20")]);
      setS(a); setRows(b);
    } catch (e) { onError(msg(e)); }
  }, [api, onError]);
  useEffect(() => { void load(); }, [load]);

  const program = async (start: string | null) => {
    try { await api("/meditation/program", "PUT", { start, target_minutes: target, weeks }); onNotice(start ? "Program started" : "Program ended"); void load(); }
    catch (e) { onError(msg(e)); }
  };
  const remove = (r: SitRow) => Alert.alert("Delete this sit?", `${r.minutes} min on ${new Date(r.started_at).toLocaleDateString()}`, [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: async () => { try { await api(`/meditation/sessions/${r.id}`, "DELETE"); void load(); } catch (e) { onError(msg(e)); } } }]);

  if (!s) return <Screen onRefresh={load}><Empty>Loading…</Empty></Screen>;
  const pg = s.program;
  const today = isoDate(new Date());
  return <Screen onRefresh={load}>
    <TileRow>
      <StatTile label="Today" value={`${Math.round(s.today_minutes)} min`} icon="🧘" tone={s.today_minutes ? "green" : "plain"}/>
      <StatTile label="This week" value={`${Math.round(s.week_minutes)} min`} icon="📅"/>
      <StatTile label="Streak" value={`${s.streak} d`} hint={`Best ${s.best_streak}`} icon="🔥"/>
    </TileRow>
    <Card>
      <Kicker>Last 7 days</Kicker>
      <Bars data={s.days.map(d => ({ label: DOW[new Date(`${d.day}T12:00:00`).getDay()], value: d.minutes, highlight: d.day === s.days[s.days.length - 1].day }))}
        goal={pg && pg.started && !pg.finished ? pg.target_minutes : undefined} format={n => `${Math.round(n)} min`}/>
      <Muted small>{s.sessions} sits · {s.total_minutes} minutes in total</Muted>
    </Card>
    <Card>
      <Kicker>Daily program</Kicker>
      {pg ? <>
        <H2>{pg.finished ? "🎉 Program finished" : pg.started ? `Day ${pg.day} of ${pg.total_days} · week ${pg.week}` : `Starts ${pg.start}`}</H2>
        <Muted>{pg.days_done} of {pg.total_days} days with {pg.target_minutes}+ minutes. {pg.today_done ? "✓ Today is done." : pg.started && !pg.finished ? `Today: ${Math.round(pg.today_minutes)} of ${pg.target_minutes} min.` : ""}</Muted>
        <Btn kind="link" title="End the program" onPress={() => Alert.alert("End the program?", "Your sits stay saved.", [{ text: "Keep it", style: "cancel" }, { text: "End", style: "destructive", onPress: () => void program(null) }])}/>
      </> : <>
        <Muted>A small daily target builds the habit. In one trial, beginners doing 13 minutes a day saw better mood, attention and memory after 8 weeks, but not after 4.</Muted>
        <Pick options={[5, 10, 13, 20]} value={target} onChange={setTarget} label={v => `${v} min a day`}/>
        <Pick options={[4, 8, 12]} value={weeks} onChange={setWeeks} label={v => `${v} weeks`}/>
        <Btn title={`Start ${target} min × ${weeks} weeks today`} onPress={() => void program(today)}/>
      </>}
    </Card>
    {(s.mood || s.stress || s.heart || s.hrv) && <Card>
      <Kicker>Before vs after (your last 30 days)</Kicker>
      {s.mood && <Muted>Mood: {signed(s.mood.change)} on average ({s.mood.n} sits)</Muted>}
      {s.stress && <Muted>Stress: {signed(s.stress.change)} on average ({s.stress.n} sits)</Muted>}
      {s.heart && <Muted>Heart rate: {signed(s.heart.change, " bpm")} on average ({s.heart.n} sits)</Muted>}
      {s.hrv && <Muted>HRV: {signed(s.hrv.change, " ms")} on average ({s.hrv.n} sits)</Muted>}
      <Muted small>Your own numbers, not a medical test. A few sits vary a lot; the trend over weeks matters more.</Muted>
    </Card>}
    {s.counting && <Card>
      <Kicker>Breath counting</Kicker>
      <Muted>{s.counting.rounds} rounds of 9 · lost count {s.counting.resets_per_10} times per 10 minutes on average</Muted>
      <Muted small>Noticing you lost count is mindfulness at work. Over weeks, fewer losses usually means steadier attention. Recent: {s.counting.trend.join(" · ")}</Muted>
    </Card>}
    {s.eyes && <Card><Kicker>Eyes check</Kicker><Muted>Eyes closed {s.eyes.closed_pct}% on average · {s.eyes.nods} nods per sit ({s.eyes.n} sits)</Muted></Card>}
    <Card>
      <Kicker>Recent sits</Kicker>
      {rows.length === 0 ? <Muted>No sits yet. Start with 5 minutes.</Muted> : rows.map(r => <TouchableOpacity key={r.id} onLongPress={() => remove(r)}
        style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.text, fontWeight: "700" }}>{PRACTICES[r.practice]?.label ?? r.practice} · {r.minutes} min{r.completed ? "" : " (early)"}</Text>
          <Muted small>{new Date(r.started_at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
            {r.mood_before && r.mood_after ? ` · ${FACES[r.mood_before]}→${FACES[r.mood_after]}` : ""}{r.hr_before && r.hr_after ? ` · ❤️ ${r.hr_before}→${r.hr_after}` : ""}
            {r.eyes_closed_pct !== null ? ` · 👁 ${r.eyes_closed_pct}%` : ""}</Muted>
        </View>
      </TouchableOpacity>)}
      {rows.length > 0 && <Muted small>Press and hold a sit to delete it.</Muted>}
    </Card>
  </Screen>;
}

/**
 * ⏰ Smart alarm: alarms that ring on the phone even offline, with wake-up challenges (math, walk, shake, voice, bathroom
 * code, photo proof, squats/pushups, bath-first), sunrise mode, smart wake window, stay-awake guard and a morning message.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Alert, AppState, PermissionsAndroid, Platform, Switch, Text, TouchableOpacity, View } from "react-native";
import * as Notifications from "expo-notifications";
import type { ApiRecord as Row } from "../api";
import { AlarmNative, type Alarm, type AlarmStatus, type AlarmStep, DAY_NAMES, daysText, getSetup, getWakeLang, hhmm, listAlarms, newAlarm,
  prepareMorning, setWakeLang, STEP_INFO, stepsText, syncWakeEvents, untilText, wakeStats } from "../alarm";
import { Hero, Ring, StatTile, TileRow } from "../charts";
import { TimeField } from "../pickers";
import { Badge, Btn, C, Card, Chips, Field, Kicker, Muted, Row as Line, Screen } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function AlarmScreen({ api, onError, onNotice, editId }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; editId?: string }) {
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [st, setSt] = useState<AlarmStatus | null>(null);
  const [setup, setSetup] = useState(getSetup());
  const [edit, setEdit] = useState<Alarm | null>(null);
  const [lang, setLang] = useState<"en" | "si">("en");
  const [stats, setStats] = useState(wakeStats());
  const refresh = useCallback(() => {
    if (!AlarmNative) return;
    setAlarms(listAlarms()); setSt(AlarmNative.getStatus()); setSetup(getSetup()); setStats(wakeStats());
  }, []);
  useEffect(() => {
    refresh(); void getWakeLang().then(setLang);
    void syncWakeEvents(api).then(r => { if (r?.points) onNotice(`🌅 +${r.points} points for waking up on time`); });
    void prepareMorning(api);
    const sub = AppState.addEventListener("change", s => { if (s === "active") refresh(); });   // back from settings / setup screens
    return () => sub.remove();
  }, [api, refresh, onNotice]);
  useEffect(() => { if (editId) { const a = listAlarms().find(x => x.id === editId); if (a) setEdit(a); } }, [editId]);

  if (!AlarmNative) return <Screen><Card><Kicker>⏰ SMART ALARM</Kicker>
    <Text style={{ color: C.text, fontWeight: "800" }}>Update the Sakuna app to use the smart alarm.</Text>
    <Muted small>It needs the new APK (it rings with the phone locked and offline, so it's built into the app).</Muted></Card></Screen>;
  const N = AlarmNative;

  const save = (a: Alarm) => {
    try {
      setAlarms(JSON.parse(N.saveAlarm(JSON.stringify(a))));
      setEdit(null); onNotice(`⏰ Alarm set for ${hhmm(a)} · ${daysText(a.days)}`);
      setSt(N.getStatus()); void prepareMorning(api, true);
    } catch (e) { onError(msg(e)); }
  };
  const toggle = (a: Alarm, on: boolean) => { setAlarms(JSON.parse(N.setEnabled(a.id, on))); setSt(N.getStatus()); };
  const remove = (a: Alarm) => Alert.alert(`Delete the ${hhmm(a)} alarm?`, "", [{ text: "Keep", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => { setAlarms(JSON.parse(N.deleteAlarm(a.id))); setSt(N.getStatus()); } }]);
  const test = (a: Alarm) => { try { N.testAlarm(a.id, 10); onNotice("🔔 Test: it rings in 10 seconds. Lock the phone to check the lock screen."); } catch (e) { onError(msg(e)); } };

  const ask = async (p: string) => {
    if (Platform.OS !== "android") return;
    try { await PermissionsAndroid.request(p as never); } catch { /* ignore */ }
    refresh();
  };
  const checks: [boolean, string, string, () => void][] = st ? [
    [st.exact, "Exact alarms", "Rings at the exact minute", () => N.openSettings("exact")],
    [st.fullScreen, "Full-screen ringing", "Shows over the lock screen", () => N.openSettings("fullscreen")],
    [st.notifications, "Notifications", "Needed for the ringing screen", () => void Notifications.requestPermissionsAsync().then(refresh).catch(() => N.openSettings("notifications"))],
    [st.battery, "Battery: no restrictions", "So ColorOS can't stop the alarm", () => N.openSettings("battery")],
    [st.overlay, "Display over other apps", "Ringing screen pops up even when you use another app", () => N.openSettings("overlay")],
    [st.activity, "Physical activity", "Walk challenge and stay-awake guard count steps", () => void ask("android.permission.ACTIVITY_RECOGNITION")],
    [st.camera, "Camera", "Code, photo, squats and bath challenges", () => void ask("android.permission.CAMERA")],
    [st.mic, "Microphone", "Tongue-twister challenge", () => void ask("android.permission.RECORD_AUDIO")],
  ] : [];
  const missing = checks.filter(c => !c[0]).length;
  const isOppo = /oppo|realme|oneplus/i.test(st?.maker || "");

  if (edit) return <AlarmEditor alarm={edit} setup={setup} onCancel={() => setEdit(null)} onSave={save}/>;

  return <Screen>
    <Hero kicker="⏰ SMART ALARM" title={st?.nextAt ? untilText(st.nextAt).split(" · ")[0] : "No alarm set"} accent={st?.nextAt ? "" : "⏰"}
      sub={st?.nextAt ? `Next alarm ${untilText(st.nextAt).split(" · ")[1]}. Rings offline, with the phone locked.` : "Add one below. It rings even offline and with the phone locked."}
      right={<Ring value={Math.min(100, stats.streak * 10)} size={92} label={`${stats.streak}`} sub="DAY STREAK"/>}>
      {!!st?.nextAt && <Muted small>{`🛏 For 7½ hours of sleep, be in bed by ${new Date(st.nextAt - (450 + 15) * 60000).toTimeString().slice(0, 5)}.`}</Muted>}
      <Btn title="＋ New alarm" onPress={() => setEdit(newAlarm())}/>
    </Hero>

    {missing > 0 && <Card style={{ borderColor: C.amber }}>
      <Kicker>{`⚙️ PHONE SETUP · ${missing} TO FIX`}</Kicker>
      <Muted small>Phones (especially OPPO/ColorOS) stop alarms unless these are allowed. Tap each one.</Muted>
      {checks.filter(c => !c[0]).map(([, title, hint, fix]) => <TouchableOpacity key={title} onPress={fix} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
        <Text style={{ fontSize: 18 }}>⚠️</Text><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{title}</Text><Muted small>{hint}</Muted></View>
        <Text style={{ color: C.green, fontWeight: "900" }}>Fix ›</Text></TouchableOpacity>)}
    </Card>}
    {isOppo && <Card>
      <Kicker>📱 OPPO / COLOROS</Kicker>
      <Muted small>1. Auto launch: ON for Sakuna. 2. Recent apps: pull down on Sakuna's card and tap the lock. 3. Battery → Sakuna → Allow background activity. 4. Notifications on the lock screen: allowed.</Muted>
      <Line><Btn kind="outline" title="Auto launch settings" onPress={() => N.openSettings("autostart")}/><Btn kind="outline" title="App settings" onPress={() => N.openSettings("app")}/></Line>
    </Card>}

    {alarms.length === 0 ? <Card><Muted>No alarms yet. Tap “＋ New alarm”.</Muted></Card> : alarms.sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)).map(a =>
      <Card key={a.id} style={{ opacity: a.enabled ? 1 : 0.55, gap: 8 }}>
        <Line>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.text, fontSize: 40, fontWeight: "900", letterSpacing: -1 }}>{hhmm(a)}</Text>
            <Muted small>{`${daysText(a.days)}${a.label ? ` · ${a.label}` : ""} · ${a.wake === "sunrise" ? "🌅 sunrise" : a.wake === "gentle" ? "🎵 gentle" : "🔔 standard"}${a.windowMinutes ? ` · 🌙 ${a.windowMinutes}-min window` : ""}`}</Muted>
          </View>
          <Switch value={a.enabled} onValueChange={v => toggle(a, v)} trackColor={{ true: C.green }}/>
        </Line>
        <Text style={{ color: C.text2 }}>{stepsText(a)}</Text>
        <Muted small>{`${a.snoozeMax ? `${a.snoozeMax} snooze${a.snoozeMax > 1 ? "s" : ""} (shorter each time)` : "No snooze"}${a.guardMinutes ? ` · 🛡 stay-awake check ${a.guardMinutes} min` : ""}${a.speak ? " · 🔊 morning message" : ""}`}</Muted>
        <Line><Btn kind="outline" title="✏️ Edit" onPress={() => setEdit(a)}/><Btn kind="outline" title="🔔 Test" onPress={() => test(a)}/>
          <View style={{ flex: 1 }}/><TouchableOpacity onPress={() => remove(a)}><Text style={{ color: C.muted, fontSize: 18 }}>🗑</Text></TouchableOpacity></Line>
      </Card>)}

    <Card>
      <Kicker>📷 CAMERA CHALLENGES SETUP</Kicker>
      {([["qr1", "Bathroom code", "Any QR code, or the barcode on your soap/toothpaste", !!setup.qr1],
        ["qr2", "Second code (bath mode)", "A different code, e.g. on the towel rack", !!setup.qr2],
        ["photo", "Photo proof object", setup.photoName ? `Saved: ${setup.photoName} (${setup.photoLabels.join(", ")})` : "Your sink, kettle, toothbrush…", setup.photoLabels.length > 0]] as const).map(([k, t, hint, ok]) =>
        <Line key={k} style={{ paddingVertical: 4 }}>
          <Text style={{ fontSize: 18 }}>{ok ? "✅" : "⬜"}</Text>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{t}</Text><Muted small>{hint}</Muted></View>
          <Btn kind="outline" title={ok ? "Redo" : "Set up"} onPress={() => { try { N.startSetup(k); } catch (e) { onError(msg(e)); } }}/>
        </Line>)}
      <Muted small>Only the code text or the object's labels are kept. Camera frames are checked on the phone and never saved or uploaded.</Muted>
    </Card>

    <Card>
      <Kicker>🌅 MORNING MESSAGE</Kicker>
      <Muted small>Each evening Sakuna writes tomorrow's wake-up message and briefing (first task, sleep, streak) and saves it on the phone, so it plays offline at wake-up.</Muted>
      <Chips options={["en", "si"] as const} value={lang} labels={{ en: "English", si: "සිංහල" }} onChange={l => { setLang(l); void setWakeLang(l).then(() => prepareMorning(api, true)); }}/>
      <Btn kind="outline" title="Prepare tomorrow's message now" onPress={() => void prepareMorning(api, true).then(ok => ok ? onNotice("🌅 Tomorrow's message is ready on this phone") : onError("Set an alarm for the next 36 hours first"))}/>
    </Card>

    <TileRow>
      <StatTile label="Streak" icon="🔥" tone="green" value={`${stats.streak}`} hint={`best ${stats.best}`}/>
      <StatTile label="On time" icon="⏰" tone="blue" value={stats.onTimeRate == null ? "—" : `${stats.onTimeRate}%`} hint="last 30 wake-ups"/>
    </TileRow>
    <TileRow>
      <StatTile label="Snoozes" icon="😴" tone="amber" value={`${stats.weekSnoozes}`} hint="this week"/>
      <StatTile label="Relapses" icon="🛌" tone="red" value={`${stats.weekRelapses}`} hint={`back to sleep · ${stats.weekGiveUps} gave up`}/>
    </TileRow>
    <Muted small>Live sleep stages from the Mi Band aren't available to other apps. For waking in light sleep, also try the band's own smart alarm in Mi Fitness, and turn on Sakuna's notifications there so the band vibrates.</Muted>
  </Screen>;
}

function Stepper({ label, value, set, min, max, step = 1, unit = "" }: { label: string; value: number; set: (n: number) => void; min: number; max: number; step?: number; unit?: string }) {
  const b = { width: 40, height: 40, borderRadius: 20, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: C.panel2 };
  return <Line style={{ paddingVertical: 2 }}>
    <Text style={{ color: C.text, flex: 1 }}>{label}</Text>
    <TouchableOpacity style={b} onPress={() => set(Math.max(min, value - step))}><Text style={{ color: C.text, fontWeight: "900" }}>−</Text></TouchableOpacity>
    <Text style={{ color: C.text, fontWeight: "900", minWidth: 56, textAlign: "center" }}>{`${value}${unit}`}</Text>
    <TouchableOpacity style={b} onPress={() => set(Math.min(max, value + step))}><Text style={{ color: C.text, fontWeight: "900" }}>＋</Text></TouchableOpacity>
  </Line>;
}

function AlarmEditor({ alarm, setup, onSave, onCancel }: { alarm: Alarm; setup: ReturnType<typeof getSetup>; onSave: (a: Alarm) => void; onCancel: () => void }) {
  const [a, setA] = useState<Alarm>(alarm);
  const up = (p: Partial<Alarm>) => setA(x => ({ ...x, ...p }));
  const toggleDay = (d: number) => up({ days: a.days.includes(d) ? a.days.filter(x => x !== d) : [...a.days, d].sort() });
  const toggleStep = (s: AlarmStep) => {
    if (s === "random") { up({ steps: a.steps[0] === "random" ? ["math"] : ["random"] }); return; }
    const cur = a.steps.filter(x => x !== "random");
    up({ steps: cur.includes(s) ? (cur.filter(x => x !== s).length ? cur.filter(x => x !== s) : ["math"]) : [...cur, s].slice(-3) });
  };
  const uses = (s: AlarmStep) => a.steps.includes(s);
  const needsSetup = (a.steps.includes("qr") || a.steps.includes("bath")) && !setup.qr1 ? "Set up your bathroom code below the alarm list, or it uses sums instead."
    : a.steps.includes("photo") && !setup.photoLabels.length ? "Set up your photo object below the alarm list, or it uses sums instead." : "";
  return <Screen>
    <Card>
      <Kicker>{alarm.id.startsWith("a") && !listAlarms().some(x => x.id === alarm.id) ? "NEW ALARM" : "EDIT ALARM"}</Kicker>
      <TimeField label="Wake-up time" value={hhmm(a)} step={1} onChange={v => { if (v) { const [h, m] = v.split(":").map(Number); up({ hour: h, minute: m }); } }}/>
      <Kicker>REPEAT</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{DAY_NAMES.map((n, i) => <TouchableOpacity key={n} onPress={() => toggleDay(i + 1)}
        style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 99, backgroundColor: a.days.includes(i + 1) ? C.green : C.glass, borderWidth: 1, borderColor: C.glassLine }}>
        <Text style={{ color: a.days.includes(i + 1) ? C.greenDark : C.text2, fontWeight: "800" }}>{n}</Text></TouchableOpacity>)}</View>
      <Muted small>{`${daysText(a.days)}${a.days.length ? "" : " (turns off after it rings)"}`}</Muted>
      <Field label="Label (optional)" value={a.label} onChangeText={t => up({ label: t.slice(0, 60) })} placeholder="e.g. Gym day"/>
    </Card>

    <Card>
      <Kicker>HOW IT WAKES YOU</Kicker>
      <Chips options={["sunrise", "gentle", "standard"] as const} value={a.wake} labels={{ sunrise: "🌅 Sunrise", gentle: "🎵 Gentle", standard: "🔔 Standard" }} onChange={w => up({ wake: w })}/>
      <Muted small>{a.wake === "sunrise" ? "Starts 10 min early: the screen brightens from amber to warm white and the sound rises from very quiet." : a.wake === "gentle" ? "A soft tone first, then the alarm after 90 seconds." : "The alarm tone, getting louder if you don't respond."}</Muted>
      <Kicker>SMART WAKE WINDOW</Kicker>
      <Chips options={["0", "15", "30"] as const} value={String(a.windowMinutes) as "0" | "15" | "30"} labels={{ "0": "Off", "15": "15 min", "30": "30 min" }} onChange={v => up({ windowMinutes: Number(v) })}/>
      {a.windowMinutes > 0 && <Muted small>Keep the phone on your bed: it rings early when you stir in the last {a.windowMinutes} minutes, or at the set time at the latest.</Muted>}
    </Card>

    <Card>
      <Kicker>TO TURN IT OFF (UP TO 3, IN ORDER)</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(Object.keys(STEP_INFO) as AlarmStep[]).map(s => {
        const on = uses(s); const pos = a.steps.indexOf(s);
        return <TouchableOpacity key={s} onPress={() => toggleStep(s)} style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, backgroundColor: on ? C.greenSoft : C.glass, borderWidth: 1, borderColor: on ? C.green : C.glassLine }}>
          <Text style={{ color: on ? C.green : C.text2, fontWeight: "800" }}>{`${on && a.steps.length > 1 ? `${pos + 1}. ` : ""}${STEP_INFO[s].icon} ${STEP_INFO[s].label}${STEP_INFO[s].camera ? " 📷" : ""}`}</Text></TouchableOpacity>; })}</View>
      {!!needsSetup && <Badge tone="amber">{needsSetup}</Badge>}
      {uses("math") && <Stepper label="Sums" value={a.mathCount} set={n => up({ mathCount: n })} min={1} max={10}/>}
      {uses("walk") && <Stepper label="Steps to walk" value={a.walkSteps} set={n => up({ walkSteps: n })} min={10} max={300} step={10}/>}
      {uses("shake") && <Stepper label="Shakes" value={a.shakes} set={n => up({ shakes: n })} min={10} max={150} step={10}/>}
      {(uses("squats") || uses("pushups")) && <Stepper label="Reps" value={a.reps} set={n => up({ reps: n })} min={3} max={40}/>}
      {uses("bath") && <Stepper label="Minimum bath time" value={a.bathMinutes} set={n => up({ bathMinutes: n })} min={3} max={40} unit=" min"/>}
      {uses("bath") && <Muted small>Bath first: scan the bathroom code (the alarm goes quiet), bathe at least {a.bathMinutes} min, then scan the second code or show the photo object. Keep the phone dry: scan after drying your hands.</Muted>}
      <Muted small>If a challenge can't run (no camera permission, no sensor), sums are used instead. After 15 minutes “Can't do it” appears, so you're never stuck.</Muted>
    </Card>

    <Card>
      <Kicker>AFTER IT RINGS</Kicker>
      <Stepper label="Snoozes allowed" value={a.snoozeMax} set={n => up({ snoozeMax: n })} min={0} max={5}/>
      {a.snoozeMax > 0 && <Stepper label="First snooze" value={a.snoozeMinutes} set={n => up({ snoozeMinutes: n })} min={3} max={15} unit=" min"/>}
      {a.snoozeMax > 0 && <Muted small>Each snooze is 3 minutes shorter and louder.</Muted>}
      <Kicker>STAY-AWAKE GUARD</Kicker>
      <Chips options={["0", "10", "20", "30"] as const} value={String(a.guardMinutes) as "0" | "10" | "20" | "30"} labels={{ "0": "Off", "10": "10 min", "20": "20 min", "30": "30 min" }} onChange={v => up({ guardMinutes: Number(v) })}/>
      {a.guardMinutes > 0 && <Muted small>After you turn it off, Sakuna checks for movement, steps and screen use. If you seem asleep again it asks “Are you awake?”, then rings a backup alarm with a different challenge.</Muted>}
      <Line><Text style={{ color: C.text, flex: 1 }}>🔊 Read the morning message aloud</Text><Switch value={a.speak} onValueChange={v => up({ speak: v })} trackColor={{ true: C.green }}/></Line>
    </Card>
    <Btn title={`Save · ${hhmm(a)} ${daysText(a.days)}`} onPress={() => onSave(a)}/>
    <Btn kind="link" title="Cancel" onPress={onCancel}/>
  </Screen>;
}

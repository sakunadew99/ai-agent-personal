/**
 * ⏰ Smart alarm: alarms that ring on the phone even offline, with wake-up challenges (math, walk, shake, voice, bathroom
 * code, photo proof, squats/pushups, bath-first), sunrise mode, smart wake window, stay-awake guard and a morning message.
 * Morning proof ("alarm 2"): brush and bath by a deadline after alarm 1, or the proof alarm rings. Bodim mode for shared rooms.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Image, PermissionsAndroid, Platform, Switch, Text, TouchableOpacity, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import type { ApiRecord as Row } from "../api";
import { AlarmNative, type Alarm, type AlarmSetup, type AlarmSound, type AlarmStatus, type AlarmStep, DAY_NAMES, daysText, getProof, getSetup, getWakeLang, hhmm,
  listAlarms, newAlarm, phoneTones, type PhoneTone, POOL_STEPS, prepareMorning, PROOF_INFO, proofPhotos, type ProofPhoto, type ProofState, type ProofStep,
  setWakeLang, skipText, SOUNDS, STEP_INFO, stepsText, syncWakeEvents, untilText, wakeStats } from "../alarm";
import { Hero, Ring, StatTile, TileRow } from "../charts";
import { DateField, isoDate, TimeField } from "../pickers";
import { Badge, Btn, C, Card, Chips, Field, Kicker, Muted, Row as Line, Screen } from "../ui";
import { msg } from "../errors";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;

export function AlarmScreen({ api, onError, onNotice, editId }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; editId?: string }) {
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [st, setSt] = useState<AlarmStatus | null>(null);
  const [setup, setSetup] = useState(getSetup());
  const [edit, setEdit] = useState<Alarm | null>(null);
  const [lang, setLang] = useState<"en" | "si">("en");
  const [stats, setStats] = useState(wakeStats());
  const [proof, setProof] = useState<ProofState | null>(getProof());
  const [photos, setPhotos] = useState<ProofPhoto[] | null>(null);
  const [pausing, setPausing] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (!AlarmNative) return;
    setAlarms(listAlarms()); setSt(AlarmNative.getStatus()); setSetup(getSetup()); setStats(wakeStats()); setProof(getProof());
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
  const today = isoDate(new Date());
  const dayAfter = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDate(d); };
  const skipped = (a: Alarm) => !!a.skipDate && a.skipDate >= today;
  const paused = (a: Alarm) => !!a.resumeOn && a.resumeOn > today;
  // Skip the next ring (holiday, day off) or pause until a date: plain dates on the phone, the alarm re-arms itself.
  const skip = (a: Alarm) => {
    if (!N.skipNext) return;
    try {
      const list: Alarm[] = JSON.parse(N.skipNext(a.id, !skipped(a))); setAlarms(list); setSt(N.getStatus());
      const now = list.find(x => x.id === a.id);
      onNotice(now && skipped(now) ? `⏭ ${skipText(now, today).slice(2)}. It rings as usual after that.` : "↩ Skip undone: it rings as usual.");
    } catch (e) { onError(msg(e)); }
  };
  const pause = (a: Alarm, date: string) => {
    if (!N.pauseUntil) return;
    try {
      const list: Alarm[] = JSON.parse(N.pauseUntil(a.id, date)); setAlarms(list); setSt(N.getStatus()); setPausing(null);
      const now = list.find(x => x.id === a.id);
      onNotice(date && now ? `⏸ ${skipText(now, today).slice(2)}` : "▶ Resumed: it rings as usual.");
    } catch (e) { onError(msg(e)); }
  };
  const remove = (a: Alarm) => Alert.alert(`Delete the ${hhmm(a)} alarm?`, "", [{ text: "Keep", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => { setAlarms(JSON.parse(N.deleteAlarm(a.id))); setSt(N.getStatus()); } }]);
  const test = (a: Alarm) => { try { N.testAlarm(a.id, 10); onNotice(a.proof ? "🔔 Test: it rings in 10 seconds. After you turn it off, the morning proof starts too (test: no points)." : "🔔 Test: it rings in 10 seconds. Lock the phone to check the lock screen."); } catch (e) { onError(msg(e)); } };
  const keepPhotos = (on: boolean) => {
    const apply = () => { try { setSetup({ ...getSetup(), ...JSON.parse(N.setKeepPhotos(on)) as Partial<AlarmSetup> }); if (!on) setPhotos(null); } catch (e) { onError(msg(e)); } };
    if (!on) { apply(); return; }
    Alert.alert("Keep proof photos?", "Your before/after photos stay on this phone only: Sakuna's private storage (not the gallery, not backed up), deleted after 7 days, opened with your fingerprint or PIN. Turning this off deletes them.",
      [{ text: "Cancel", style: "cancel" }, { text: "Keep them", onPress: apply }]);
  };
  const viewPhotos = async () => {
    const level = await LocalAuthentication.getEnrolledLevelAsync().catch(() => LocalAuthentication.SecurityLevel.NONE);
    if (level === LocalAuthentication.SecurityLevel.NONE) { onError("Set a screen lock (PIN, pattern or fingerprint) on this phone first."); return; }
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: "Unlock your proof photos", disableDeviceFallback: false, cancelLabel: "Cancel" });
    if (r.success) setPhotos(proofPhotos());
  };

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
    [st.mic, "Microphone", "Tongue twister and the bath water check", () => void ask("android.permission.RECORD_AUDIO")],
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

    {proof && <ProofToday p={proof} onOpen={() => { try { N.openProof(); } catch (e) { onError(msg(e)); } }}/>}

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
        <Muted small>{`${a.snoozeMax ? `${a.snoozeMax} snooze${a.snoozeMax > 1 ? "s" : ""} (shorter each time)` : "No snooze"}${a.proof ? ` · 🪥🚿 proof within ${a.proofMinutes} min` : a.guardMinutes ? ` · 🛡 stay-awake check ${a.guardMinutes} min` : ""}${a.quiet ? " · 🏠 bodim mode" : ""}${a.speak ? " · 🔊 morning message" : ""}`}</Muted>
        {a.enabled && !!skipText(a, today) && <Badge tone="amber">{skipText(a, today)}</Badge>}
        <Line><Btn kind="outline" title="✏️ Edit" onPress={() => setEdit(a)}/><Btn kind="outline" title="🔔 Test" onPress={() => test(a)}/>
          <View style={{ flex: 1 }}/><TouchableOpacity onPress={() => remove(a)}><Text style={{ color: C.muted, fontSize: 18 }}>🗑</Text></TouchableOpacity></Line>
        {a.enabled && !!N.skipNext && <Line>
          {a.days.length > 0 && !paused(a) && <Btn kind="outline" title={skipped(a) ? "↩ Undo skip" : "⏭ Skip next"} onPress={() => skip(a)}/>}
          <Btn kind="outline" title={paused(a) ? "▶ Resume now" : "⏸ Pause…"} onPress={() => (paused(a) ? pause(a, "") : setPausing(pausing === a.id ? null : a.id))}/>
        </Line>}
        {pausing === a.id && <View style={{ gap: 6 }}>
          <Muted small>Pause for a holiday or leave: it rings again on the day you pick.</Muted>
          <Line><Btn kind="outline" title="3 days" onPress={() => pause(a, dayAfter(3))}/><Btn kind="outline" title="1 week" onPress={() => pause(a, dayAfter(7))}/>
            <Btn kind="outline" title="2 weeks" onPress={() => pause(a, dayAfter(14))}/></Line>
          <DateField label="Rings again on" value={null} min={dayAfter(1)} onChange={v => { if (v) pause(a, v); }}/>
        </View>}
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
      <Kicker>🪥🚿 MORNING PROOF SETUP</Kicker>
      {([["paste", "Toothpaste code", "The barcode on your toothpaste box or tube: starts brushing", !!setup.paste],
        ["soap", "Soap / kit tag", "The barcode on your soap box, or a QR on your toiletry basket: starts the bath", !!setup.soap],
        ["towel", "Your towel", "Its colours, for the after photo", setup.towel],
        ["water", "Shower sound (optional)", "Record your own shower or bucket so the water check matches it", setup.water]] as const).map(([k, t, hint, ok]) =>
        <Line key={k} style={{ paddingVertical: 4 }}>
          <Text style={{ fontSize: 18 }}>{ok ? "✅" : "⬜"}</Text>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{t}</Text><Muted small>{hint}</Muted></View>
          <Btn kind="outline" title={ok ? "Redo" : "Set up"} onPress={() => { try { N.startSetup(k); } catch (e) { onError(msg(e)); } }}/>
        </Line>)}
      <Line style={{ paddingVertical: 4 }}>
        <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>Keep my proof photos</Text>
          <Muted small>Off: photos are checked and thrown away. On: kept 7 days on this phone only, opened with your fingerprint.</Muted></View>
        <Switch value={setup.keepPhotos} onValueChange={keepPhotos} trackColor={{ true: C.green }}/>
      </Line>
      {setup.keepPhotos && !photos && <Btn kind="outline" title="🔒 View my proof photos" onPress={() => void viewPhotos()}/>}
      {photos && <View style={{ gap: 8 }}>
        {photos.length ? photos.map(ph => <View key={ph.uri} style={{ gap: 4 }}>
          <Image source={{ uri: ph.uri }} style={{ width: "100%", aspectRatio: 3 / 4, borderRadius: 16 }} resizeMode="cover"/>
          <Muted small>{`${ph.day} · ${ph.kind}`}</Muted></View>) : <Muted>No photos kept yet.</Muted>}
        <Line><Btn kind="outline" title="Hide" onPress={() => setPhotos(null)}/>
          <Btn kind="danger" title="Delete all" onPress={() => { try { N.deleteProofPhotos(); setPhotos([]); } catch (e) { onError(msg(e)); } }}/></Line>
      </View>}
      <Muted small>Codes, a colour fingerprint of your towel and 16 numbers describing your shower's sound are all that's saved. Photos and sound are checked on the phone; nothing is uploaded.</Muted>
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
    {stats.weekProofDays > 0 && <TileRow>
      <StatTile label="Morning proof" icon="🪥" tone="green" value={`${stats.weekProofs}/${stats.weekProofDays}`} hint="brushed & bathed on time, this week"/>
    </TileRow>}
    <TileRow>
      <StatTile label="Snoozes" icon="😴" tone="amber" value={`${stats.weekSnoozes}`} hint="this week"/>
      <StatTile label="Relapses" icon="🛌" tone="red" value={`${stats.weekRelapses}`} hint={`back to sleep · ${stats.weekGiveUps} gave up`}/>
    </TileRow>
    <Muted small>Live sleep stages from the Mi Band aren't available to other apps. For waking in light sleep, also try the band's own smart alarm in Mi Fitness, and turn on Sakuna's notifications there so the band vibrates.</Muted>
  </Screen>;
}

function ProofToday({ p, onOpen }: { p: ProofState; onOpen: () => void }) {
  const final = ["done", "missed", "sick", "replaced"].includes(p.state);
  const t = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const results: Record<string, string> = { ontime: "✅ Proof done before the deadline", late: "✅ Proof done (after the proof alarm)",
    missed: "Proof missed today", sick: "🤒 Proof off today (sick)", replaced: "💪 Replacement task done" };
  const title = final ? results[p.result || ""] || "Proof finished"
    : p.state === "ringing" ? "⏰ Proof alarm ringing" : p.state === "busy" ? `🚿 Bathroom busy · alarm at ${t(p.nextRingAt)}`
    : p.firstRingAt ? `⏰ Proof alarm again at ${t(p.nextRingAt)}` : `🪥🚿 Proof by ${t(p.deadline)}`;
  return <Card style={{ gap: 8, borderColor: final ? C.green : C.amber }}>
    <Kicker>{p.test ? "TODAY'S MORNING PROOF · TEST (NO POINTS)" : "TODAY'S MORNING PROOF"}</Kicker>
    <Text style={{ color: C.text, fontSize: 18, fontWeight: "900" }}>{title}</Text>
    <Muted small>{p.steps.map(s => `${PROOF_INFO[s]?.icon || ""} ${PROOF_INFO[s]?.label || s}${p.done.includes(s) ? " ✓" : ""}`).join("  ·  ")}</Muted>
    {!final && <Btn title="Continue the proof" onPress={onOpen}/>}
  </Card>;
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
  const sound: AlarmSound = a.sound || "default";
  const [tones, setTones] = useState<PhoneTone[] | null>(null);
  useEffect(() => () => { try { AlarmNative?.stopPreview?.(); } catch { /* older APK */ } }, []);
  const preview = (s: AlarmSound, uri = "") => { try { AlarmNative?.previewSound?.(s, uri); } catch { /* older APK */ } };
  const pickSound = (s: AlarmSound) => {
    up({ sound: s });
    if (s === "tone") { if (!tones) setTones(phoneTones()); if (a.toneUri) preview(s, a.toneUri); } else preview(s);
  };
  const toggleDay = (d: number) => up({ days: a.days.includes(d) ? a.days.filter(x => x !== d) : [...a.days, d].sort() });
  const toggleStep = (s: AlarmStep) => {
    if (s === "random") { up({ steps: a.steps[0] === "random" ? ["math"] : ["random"] }); return; }
    const cur = a.steps.filter(x => x !== "random");
    up({ steps: cur.includes(s) ? (cur.filter(x => x !== s).length ? cur.filter(x => x !== s) : ["math"]) : [...cur, s].slice(-3) });
  };
  const uses = (s: AlarmStep) => a.steps.includes(s);
  const random = a.steps[0] === "random";
  const inPlay = (s: AlarmStep) => uses(s) || (random && a.randomPool.includes(s));     // steppers for the random picks too
  const toggleProof = (s: ProofStep, on: boolean) => {
    const order: ProofStep[] = ["brush", "bath", "towel"];
    const next = on ? order.filter(x => x === s || a.proofSteps.includes(x)) : a.proofSteps.filter(x => x !== s);
    if (next.length) up({ proofSteps: next });
  };
  const proofMissing = [!setup.paste && a.proofSteps.includes("brush") && "toothpaste code", !setup.soap && a.proofSteps.includes("bath") && "soap tag",
    !setup.towel && a.proofSteps.includes("towel") && "towel"].filter(Boolean) as string[];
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
      <Muted small>{a.wake === "sunrise" ? "Starts 10 min early: the screen brightens from amber to warm white and the sound rises from very quiet." : a.wake === "gentle" ? (sound === "default" ? "A soft tone first, then the alarm after 90 seconds." : "Your sound starts quietly, then gets louder after 90 seconds.") : "Your sound, getting louder if you don't respond."}</Muted>
      {!!AlarmNative?.previewSound && <>
        <Kicker>SOUND</Kicker>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(Object.keys(SOUNDS) as AlarmSound[]).map(k =>
          <TouchableOpacity key={k} onPress={() => pickSound(k)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: sound === k ? C.greenSoft : C.glass, borderWidth: 1, borderColor: sound === k ? C.green : C.glassLine }}>
            <Text style={{ color: sound === k ? C.green : C.text2, fontWeight: "800" }}>{SOUNDS[k]}</Text></TouchableOpacity>)}</View>
        {sound === "tone" && <View style={{ gap: 2 }}>
          {!a.toneUri && <Badge tone="amber">Pick one of your phone's alarm tones below.</Badge>}
          {(tones || []).length === 0 ? <Muted small>No alarm tones found on this phone: pick a melody instead.</Muted> : (tones || []).slice(0, 40).map(t =>
            <TouchableOpacity key={t.uri} onPress={() => { up({ toneUri: t.uri, toneName: t.name.slice(0, 60) }); preview("tone", t.uri); }} style={{ paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }}>
              <Text style={{ color: a.toneUri === t.uri ? C.green : C.text, fontWeight: a.toneUri === t.uri ? "900" : "600" }}>{`${a.toneUri === t.uri ? "✓ " : ""}${t.name}`}</Text></TouchableOpacity>)}
        </View>}
        <Line><Btn kind="outline" title="▶ Play" onPress={() => preview(sound, a.toneUri || "")}/><Btn kind="link" title="Stop" onPress={() => { try { AlarmNative?.stopPreview?.(); } catch { /* older APK */ } }}/></Line>
        <Muted small>Melodies are made on the phone. In small studies, melodic alarms left people less groggy than harsh beeps. If the phone restarts in the night, the alarm still rings before you unlock (a melody, and sums instead of camera or voice challenges).</Muted>
      </>}
      <Kicker>SMART WAKE WINDOW</Kicker>
      <Chips options={["0", "15", "30"] as const} value={String(a.windowMinutes) as "0" | "15" | "30"} labels={{ "0": "Off", "15": "15 min", "30": "30 min" }} onChange={v => up({ windowMinutes: Number(v) })}/>
      {a.windowMinutes > 0 && <Muted small>Keep the phone on your bed: it rings early when you stir in the last {a.windowMinutes} minutes, or at the set time at the latest.</Muted>}
      <Line style={{ paddingTop: 4 }}>
        <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>🏠 Bodim mode (shared room)</Text>
          <Muted small>Strong vibration and a flashing screen first, quiet sound with a volume cap, and your earphones first when connected.</Muted></View>
        <Switch value={a.quiet} onValueChange={v => up({ quiet: v })} trackColor={{ true: C.green }}/>
      </Line>
    </Card>

    <Card>
      <Kicker>TO TURN IT OFF (UP TO 3, IN ORDER)</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(Object.keys(STEP_INFO) as AlarmStep[]).map(s => {
        const on = uses(s); const pos = a.steps.indexOf(s);
        return <TouchableOpacity key={s} onPress={() => toggleStep(s)} style={{ paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16, backgroundColor: on ? C.greenSoft : C.glass, borderWidth: 1, borderColor: on ? C.green : C.glassLine }}>
          <Text style={{ color: on ? C.green : C.text2, fontWeight: "800" }}>{`${on && a.steps.length > 1 ? `${pos + 1}. ` : ""}${STEP_INFO[s].icon} ${STEP_INFO[s].label}${STEP_INFO[s].camera ? " 📷" : ""}`}</Text></TouchableOpacity>; })}</View>
      {!!needsSetup && <Badge tone="amber">{needsSetup}</Badge>}
      {random && <>
        <Kicker>🎲 RANDOM PICKS ONE OF</Kicker>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{POOL_STEPS.map(s => {
          const on = a.randomPool.includes(s);
          return <TouchableOpacity key={s} onPress={() => up({ randomPool: on ? a.randomPool.filter(x => x !== s) : [...a.randomPool, s] })}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: on ? C.greenSoft : C.glass, borderWidth: 1, borderColor: on ? C.green : C.glassLine }}>
            <Text style={{ color: on ? C.green : C.text2, fontWeight: "800" }}>{`${STEP_INFO[s].icon} ${STEP_INFO[s].label}`}</Text></TouchableOpacity>; })}</View>
        <Muted small>{a.randomPool.length ? `Each morning one of: ${a.randomPool.map(s => STEP_INFO[s].label).join(", ")}.` : "None picked: any challenge that's set up."}</Muted>
      </>}
      {inPlay("math") && <Stepper label="Sums" value={a.mathCount} set={n => up({ mathCount: n })} min={1} max={10}/>}
      {inPlay("walk") && <Stepper label="Steps to walk" value={a.walkSteps} set={n => up({ walkSteps: n })} min={10} max={300} step={10}/>}
      {inPlay("shake") && <Stepper label="Shakes" value={a.shakes} set={n => up({ shakes: n })} min={10} max={150} step={10}/>}
      {(inPlay("squats") || inPlay("pushups")) && <Stepper label="Reps" value={a.reps} set={n => up({ reps: n })} min={3} max={40}/>}
      {uses("bath") && <Stepper label="Minimum bath time" value={a.bathMinutes} set={n => up({ bathMinutes: n })} min={3} max={40} unit=" min"/>}
      {uses("bath") && <Muted small>Bath first: scan the bathroom code (the alarm goes quiet), bathe at least {a.bathMinutes} min, then scan the second code or show the photo object. Keep the phone dry: scan after drying your hands.</Muted>}
      <Muted small>If a challenge can't run (no camera permission, no sensor), sums are used instead. After 15 minutes “Can't do it” appears, so you're never stuck.</Muted>
    </Card>

    <Card>
      <Kicker>🪥🚿 MORNING PROOF (ALARM 2)</Kicker>
      <Line>
        <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>Prove you brushed and bathed</Text>
          <Muted small>After you turn this alarm off you get time to brush and bathe. Not done in time, or back in bed: the proof alarm rings until you start.</Muted></View>
        <Switch value={a.proof} onValueChange={v => up({ proof: v })} trackColor={{ true: C.green }}/>
      </Line>
      {a.proof && <>
        <Kicker>DEADLINE AFTER ALARM 1</Kicker>
        <Chips options={["15", "20", "25", "30", "45"] as const} value={String(a.proofMinutes) as "15" | "20" | "25" | "30" | "45"}
          labels={{ "15": "15 min", "20": "20 min", "25": "25 min", "30": "30 min", "45": "45 min" }} onChange={v => up({ proofMinutes: Number(v) })}/>
        <Kicker>WHAT YOU PROVE</Kicker>
        {(Object.keys(PROOF_INFO) as ProofStep[]).map(k => <Line key={k} style={{ paddingVertical: 2 }}>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{`${PROOF_INFO[k].icon} ${PROOF_INFO[k].label}`}</Text><Muted small>{PROOF_INFO[k].hint}</Muted></View>
          <Switch value={a.proofSteps.includes(k)} onValueChange={v => toggleProof(k, v)} trackColor={{ true: C.green }}/>
        </Line>)}
        {a.proofSteps.includes("bath") && <Stepper label="Minimum bath time" value={a.bathMinutes} set={n => up({ bathMinutes: n })} min={3} max={40} unit=" min"/>}
        {proofMissing.length > 0 && <Badge tone="amber">{`Set up your ${proofMissing.join(", ")} under Morning proof setup (until then a tap starts that step).`}</Badge>}
        <Muted small>The proof alarm rings for 3 minutes, then again every 5 (never longer than an hour). Bathroom busy: it waits 10 minutes (twice). I'm sick: off for today, streak paused. 15 minutes after it first rang, “Can't do it” offers 30 squats + 5 sums instead.</Muted>
      </>}
    </Card>

    <Card>
      <Kicker>AFTER IT RINGS</Kicker>
      <Stepper label="Snoozes allowed" value={a.snoozeMax} set={n => up({ snoozeMax: n })} min={0} max={5}/>
      {a.snoozeMax > 0 && <Stepper label="First snooze" value={a.snoozeMinutes} set={n => up({ snoozeMinutes: n })} min={3} max={15} unit=" min"/>}
      {a.snoozeMax > 0 && <Muted small>Each snooze is 3 minutes shorter and louder.</Muted>}
      <Kicker>STAY-AWAKE GUARD</Kicker>
      <Chips options={["0", "10", "20", "30"] as const} value={String(a.guardMinutes) as "0" | "10" | "20" | "30"} labels={{ "0": "Off", "10": "10 min", "20": "20 min", "30": "30 min" }} onChange={v => up({ guardMinutes: Number(v) })}/>
      {a.proof ? <Muted small>With morning proof on, a stricter back-to-bed check runs until the proof is done instead: only steps count (scrolling in bed doesn't), and 5 minutes without steps rings the proof alarm.</Muted>
        : a.guardMinutes > 0 && <Muted small>After you turn it off, Sakuna checks for movement, steps and screen use. If you seem asleep again it asks “Are you awake?”, then rings a backup alarm with a different challenge.</Muted>}
      <Line><Text style={{ color: C.text, flex: 1 }}>🔊 Read the morning message aloud</Text><Switch value={a.speak} onValueChange={v => up({ speak: v })} trackColor={{ true: C.green }}/></Line>
    </Card>
    <Btn title={`Save · ${hhmm(a)} ${daysText(a.days)}`} onPress={() => onSave(sound === "tone" && !a.toneUri ? { ...a, sound: "morning" } : a)}/>
    <Btn kind="link" title="Cancel" onPress={onCancel}/>
  </Screen>;
}

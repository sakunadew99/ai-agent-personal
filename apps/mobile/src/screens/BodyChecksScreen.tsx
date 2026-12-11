import React, { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Switch, Text, TouchableOpacity, View } from "react-native";

import type { ApiRecord as Row } from "../api";
import { Bars } from "../charts";
import { msg } from "../errors";
import {
  blinkText, canCheck, canEyeBreaks, clearDistanceCalibration, distanceCalibrated, distanceText, eyeBreaks, openCheck, setEyeBreaks,
  takeCheckResult, type CheckMode, type CheckResult, type EyeBreaks,
} from "../meditation";
import { Shield } from "../shield";
import { Badge, Btn, C, Card, chip, Empty, H2, Kicker, Muted, Screen } from "../ui";

/**
 * Eye and body checks measured on the phone: blink rate (ML Kit face model), screen distance (eye gap + camera focal
 * length, calibrated once), finger pulse (torch + camera), and 20-20-20 eye-break reminders. Camera frames never leave
 * the phone; only the numbers are saved. Not a medical test.
 */
type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type P = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void };
type Saved = { id: string; kind: "blink" | "distance" | "pulse"; value: number; details: Record<string, unknown>; measured_at: string };
type Item = { latest: Saved; avg30: number | null; n30: number; series: { at: string; value: number }[] } | null;
type Summary = { blink: Item; distance: Item; pulse: Item };

const tone = (t: "green" | "amber" | "red") => (t === "green" ? C.green : t === "amber" ? C.amber : C.red);
const when = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The saved reading for a finished check, or a reason it isn't worth saving. */
function toCheck(r: CheckResult): { body: Record<string, unknown> } | { why: string } {
  const at = new Date(r.at).toISOString();
  if (r.mode === "blink") {
    if (!r.valid) return { why: (r.fps ?? 0) < 8 ? "The camera was too slow on this phone to catch every blink. Try in brighter light." : "Sakuna saw your face for less than 20 seconds. Hold the phone in front of you and try again." };
    return { body: { kind: "blink", value: r.per_min, measured_at: at, details: { blinks: r.blinks, face_s: r.face_s, fps: r.fps, long_closures: r.long_closures } } };
  }
  if (r.mode === "distance") {
    if (!r.cm) return { why: "Sakuna couldn't see both eyes long enough." };
    return { body: { kind: "distance", value: r.cm, measured_at: at, details: { close_pct: r.close_pct, calibrated: !!r.calibrated, samples: r.samples } } };
  }
  if (r.mode === "pulse") {
    if (!r.valid || !r.bpm) return { why: "The pulse wasn't steady enough. Rest your hand on a table, cover the camera and flash fully, keep still and try again." };
    return { body: { kind: "pulse", value: r.bpm, measured_at: at, details: { quality: r.quality, ...(r.rmssd ? { rmssd: r.rmssd } : {}), context: "check" } } };
  }
  return { why: "" };
}

export function BodyChecksScreen({ api, onError, onNotice }: P) {
  const [sum, setSum] = useState<Summary | null>(null);
  const [last, setLast] = useState<{ r: CheckResult; saved?: Saved; why?: string } | null>(null);
  const [breaks, setBreaks] = useState<EyeBreaks | null>(() => eyeBreaks());
  const [calibrated, setCalibrated] = useState(() => distanceCalibrated());

  const load = useCallback(async () => {
    try { setSum(await api<Summary>("/body-checks/summary")); } catch (e) { onError(msg(e)); }
  }, [api, onError]);

  const take = useCallback(async () => {
    setBreaks(eyeBreaks()); setCalibrated(distanceCalibrated());
    const r = takeCheckResult();
    if (!r || r.mode === "meditate" || (r.mode === "pulse" && r.context && r.context !== "check")) return;
    const c = toCheck(r);
    if ("why" in c) { setLast({ r, why: c.why }); return; }
    try {
      const saved = await api<Saved>("/body-checks", "POST", c.body);
      setLast({ r, saved }); onNotice("Saved"); void load();
    } catch (e) { setLast({ r, why: msg(e) }); }
  }, [api, load, onNotice]);

  useEffect(() => {
    void load(); void take();
    const sub = AppState.addEventListener("change", s => { if (s === "active") void take(); });
    return () => sub.remove();
  }, [load, take]);

  const run = async (mode: CheckMode) => { setLast(null); const why = await openCheck(mode, { context: "check" }); if (why) onError(why); };
  const remove = (s: Saved) => Alert.alert("Delete this reading?", when(s.measured_at), [{ text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: async () => { try { await api(`/body-checks/${s.id}`, "DELETE"); setLast(null); void load(); } catch (e) { onError(msg(e)); } } }]);
  const setBreak = (on: boolean, minutes: number) => { const b = setEyeBreaks(on, minutes); if (b) setBreaks(b); };

  const history = (item: Item, unit: string) => item ? <View style={{ gap: 6 }}>
    <Muted small>Latest {item.latest.value} {unit} · {when(item.latest.measured_at)}{item.avg30 !== null ? ` · 30-day average ${item.avg30} (${item.n30})` : ""}</Muted>
    {item.series.length > 1 && <Bars height={90} data={item.series.map(p => ({ label: new Date(p.at).getDate().toString(), value: p.value }))} format={n => `${Math.round(n)}`}/>}
  </View> : <Muted small>No readings yet.</Muted>;

  const result = last && (() => {
    const r = last.r;
    if (last.why) return <Card><Kicker>Not saved</Kicker><Muted>{last.why}</Muted></Card>;
    if (r.mode === "blink" && r.per_min !== undefined) {
      const t = blinkText(r.per_min);
      return <Card accent><Kicker>Blink check</Kicker><H2>{r.per_min} blinks a minute</H2>
        <Badge tone={t.tone}>{t.tone === "green" ? "Good" : t.tone === "amber" ? "Low-ish" : "Low"}</Badge>
        <Text style={{ color: tone(t.tone) }}>{t.text}</Text>
        <Muted small>{r.blinks} blinks in {r.face_s} s with your face in view · {r.fps} frames a second{r.long_closures ? ` · ${r.long_closures} longer closures` : ""}</Muted>
        {last.saved && <Btn kind="link" title="Delete this reading" onPress={() => remove(last.saved!)}/>}
      </Card>;
    }
    if (r.mode === "distance" && r.cm !== undefined) {
      const t = distanceText(r.cm, r.close_pct ?? 0);
      return <Card accent><Kicker>Screen distance</Kicker><H2>{Math.round(r.cm)} cm</H2>
        <Text style={{ color: tone(t.tone) }}>{t.text}</Text>
        <Muted small>Under 30 cm {r.close_pct}% of the time · {r.calibrated ? "calibrated" : "not calibrated (rough)"}</Muted>
        {last.saved && <Btn kind="link" title="Delete this reading" onPress={() => remove(last.saved!)}/>}
      </Card>;
    }
    if (r.mode === "pulse" && r.bpm) return <Card accent><Kicker>Finger pulse</Kicker><H2>❤️ {r.bpm} bpm</H2>
      <Muted>Signal: {r.quality}{r.rmssd ? ` · HRV (RMSSD) about ${r.rmssd} ms` : ""}. A resting pulse for adults is usually 60 to 100.</Muted>
      <Muted small>A camera estimate, not a medical reading. Measure sitting, after a few calm minutes.</Muted>
      {last.saved && <Btn kind="link" title="Delete this reading" onPress={() => remove(last.saved!)}/>}
    </Card>;
    return null;
  })();

  return <Screen onRefresh={load}>
    {!canCheck() && <Card><Muted>The camera checks need the newest Sakuna APK.</Muted></Card>}
    {result}
    <Card>
      <Kicker>👁 Blink check · 60 s</Kicker>
      <Muted>Read a short text while Sakuna counts blinks with the front camera. Relaxed blinking is about 15 to 20 a minute; on screens it often drops below 10.</Muted>
      <Btn title="Start blink check" disabled={!canCheck()} onPress={() => void run("blink")}/>
      {sum ? history(sum.blink, "a min") : null}
    </Card>
    <Card>
      <Kicker>📏 Screen distance · 30 s</Kicker>
      <Muted>Shows how far your eyes are from the screen while you hold the phone as usual. {calibrated ? "Calibrated for your eyes ✓" : "Calibrate once inside the check (hold at 40 cm, about elbow to fingertips) for a personal reading."}</Muted>
      <Btn title="Check my distance" disabled={!canCheck()} onPress={() => void run("distance")}/>
      {calibrated && <Btn kind="link" title="Forget my calibration" onPress={() => { clearDistanceCalibration(); setCalibrated(false); }}/>}
      {sum ? history(sum.distance, "cm") : null}
    </Card>
    <Card>
      <Kicker>❤️ Finger pulse · 30 s</Kicker>
      <Muted>Cover the back camera and flash with a fingertip. The torch shines through your finger and the camera sees each heartbeat.</Muted>
      <Btn title="Measure my pulse" disabled={!canCheck()} onPress={() => void run("pulse")}/>
      {sum ? history(sum.pulse, "bpm") : null}
    </Card>
    <Card>
      <Kicker>⏱ 20-20-20 eye breaks</Kicker>
      <Muted>After 20 minutes of screen use: look at something about 6 m (20 ft) away for 20 seconds. A screen off for 20 seconds counts as a break.</Muted>
      {!canEyeBreaks() ? <Muted small>Needs the newest Sakuna APK.</Muted> : <>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ color: C.text, flex: 1, fontWeight: "700" }}>Remind me</Text>
          <Switch value={!!breaks?.on} onValueChange={v => setBreak(v, breaks?.minutes ?? 20)}/>
        </View>
        {breaks?.on && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {[20, 30, 45].map(m => <TouchableOpacity key={m} style={chip(breaks.minutes === m)} onPress={() => setBreak(true, m)}>
            <Text style={{ color: breaks.minutes === m ? C.green : C.text }}>Every {m} min</Text></TouchableOpacity>)}
        </View>}
        {breaks?.on && !breaks.running && <>
          <Muted small>The reminder runs inside Sakuna Shield. Turn on Sakuna in Accessibility settings for it to work.</Muted>
          <Btn kind="outline" title="Open Accessibility settings" onPress={() => Shield?.openAccessibilitySettings()}/>
        </>}
        {breaks?.on && breaks.running && <Muted small>On ✓ · {breaks.today} reminder{breaks.today === 1 ? "" : "s"} today</Muted>}
      </>}
    </Card>
    {sum === null && <Empty>Loading…</Empty>}
    <Card><Muted small>🔒 Camera frames are analysed on this phone and thrown away. Nothing is recorded, uploaded or sent to AI; only the numbers are saved. These checks are guides, not medical tests: see an eye doctor or GP if something worries you.</Muted></Card>
  </Screen>;
}

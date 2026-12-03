/**
 * Guided ▶ Play: one step at a time with a big timer, zones with "⬅ LEFT / RIGHT ➡" style cues and vibration at each switch,
 * how-to tips, rep counters, +30 s / skip / next. When Sakuna goes to the background the cues continue as notifications.
 * Each finished step is ticked and its real time is sent, so Sakuna learns how long things really take.
 */
import React, { useEffect, useRef, useState } from "react";
import { AppState, Modal, ScrollView, Text, TouchableOpacity, Vibration, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import * as SecureStore from "expo-secure-store";
import { canSpeak, speak, stopSpeaking } from "../native";
import { cancelGuidedCues, scheduleGuidedCues } from "../notify";
import { Btn, C } from "../ui";
import { HowToSheet } from "./HowToSheet";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.ceil(s) % 60)).padStart(2, "0")}`;

export function GuidedPlay({ api, r, day, stepIds, onTick, onClose, onNotice }: { api: Api; r: Row; day: string; stepIds?: string[];
  onTick: (step: string, done: boolean) => Promise<Row | null>; onClose: () => void; onNotice: (m: string) => void }) {
  const all: Row[] = (r.steps || []) as Row[];
  const steps = stepIds ? all.filter(s => stepIds.includes(String(s.id))) : all.filter(s => !(r.done_step_ids as string[] || []).includes(String(s.id)));
  const [i, setI] = useState(0);
  const [startedAt, setStartedAt] = useState(Date.now());       // when this step started (minus pauses)
  const [extra, setExtra] = useState(0);                         // +30 s presses
  const [paused, setPaused] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [count, setCount] = useState(0);
  const [hand, setHand] = useState<string | null>(null);
  const [howto, setHowto] = useState(false);
  const [finished, setFinished] = useState<number | null>(null);
  const t0 = useRef(Date.now());
  const lastZone = useRef(-1);
  const [voice, setVoice] = useState(false);                     // 🔊 spoken cues (Android text-to-speech, on the phone only)
  useEffect(() => { if (canSpeak()) void SecureStore.getItemAsync("sakuna.voiceCues").then(v => setVoice(v !== "off")).catch(() => setVoice(true)); }, []);
  const toggleVoice = () => { const v = !voice; setVoice(v); if (!v) stopSpeaking(); void SecureStore.setItemAsync("sakuna.voiceCues", v ? "on" : "off").catch(() => undefined); };
  const step = steps[i];
  const total = step ? (Number(step.seconds) || 0) + extra : 0;
  const elapsed = ((paused ?? now) - startedAt) / 1000;
  const left = total - elapsed;
  const zones: Row[] = (step?.zones as Row[]) || [];
  let zi = -1, zoneLeft = 0;
  if (zones.length) { let acc = 0; for (let k = 0; k < zones.length; k++) { acc += Number(zones[k].seconds); if (elapsed < acc) { zi = k; zoneLeft = acc - elapsed; break; } } }

  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, []);
  useEffect(() => { if (all.some(s => s.options?.alternate_hand)) api<Row>("/routines/hand-today").then(x => setHand(String(x.hand))).catch(() => undefined); }, [api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (zi >= 0 && zi !== lastZone.current) { if (lastZone.current >= 0) { Vibration.vibrate(350); if (voice) speak(String(zones[zi].label)); } lastZone.current = zi; } }, [zi]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (voice && step && finished == null) speak(zones.length ? `${step.title}. ${zones[0].label}` : String(step.title)); }, [i, voice]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (voice && finished != null) speak(`${r.name} done. Well done!`); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopSpeaking(), []);
  useEffect(() => {   // timer / sides finished: vibrate, then move on by itself
    if (!step || paused != null || !(step.step_type === "timer" || step.step_type === "sides") || total <= 0) return;
    if (left <= 0) { Vibration.vibrate([0, 300, 150, 300]); if (voice) speak("Time's up"); const id = setTimeout(() => void next(true), 1200); return () => clearTimeout(id); }
  }, [left <= 0, i, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // background: keep the cues coming as notifications
    const sub = AppState.addEventListener("change", st => {
      if (!step || paused != null) return;
      if (st === "active") { void cancelGuidedCues(); return; }
      const cues: { in: number; title: string }[] = [];
      let acc = 0;
      for (const z of zones) { if (acc - elapsed > 1) cues.push({ in: acc - elapsed, title: `➡ ${z.label}` }); acc += Number(z.seconds); }
      if (total > 0 && left > 1) cues.push({ in: left, title: `✓ ${step.title}: time's up` });
      void scheduleGuidedCues(cues);
    });
    return () => sub.remove();
  }, [i, paused, step, elapsed, left, total]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { void cancelGuidedCues(); }, []);

  async function next(done: boolean) {
    if (!step) return;
    const secs = Math.round(((paused ?? Date.now()) - startedAt) / 1000);
    if (done) {
      void onTick(String(step.id), true);
      if (secs >= 3) void api(`/routines/steps/${step.id}/time`, "POST", { seconds: Math.min(14400, secs), day }).catch(() => undefined);
    }
    lastZone.current = -1; setExtra(0); setPaused(null); setCount(0); void cancelGuidedCues();
    if (i + 1 >= steps.length) { setFinished(Math.round((Date.now() - t0.current) / 60000 * 10) / 10); Vibration.vibrate([0, 200, 100, 200, 100, 400]); return; }
    setI(i + 1); setStartedAt(Date.now());
  }
  const pause = () => { if (paused == null) setPaused(Date.now()); else { setStartedAt(s => s + (Date.now() - paused)); setPaused(null); } };

  const big = { color: "#fff", fontWeight: "900" as const, textAlign: "center" as const };
  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "#121a2b", paddingTop: 40 }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16 }}>
        <TouchableOpacity onPress={onClose}><Text style={{ color: "#fff", fontSize: 22 }}>✕</Text></TouchableOpacity>
        <Text style={{ ...big, flex: 1, fontSize: 16 }}>{`${r.icon} ${r.name}`}</Text>
        {canSpeak() && <TouchableOpacity onPress={toggleVoice} accessibilityLabel={voice ? "Turn spoken cues off" : "Turn spoken cues on"} style={{ paddingHorizontal: 10 }}>
          <Text style={{ fontSize: 18 }}>{voice ? "🔊" : "🔈"}</Text></TouchableOpacity>}
        <Text style={{ color: "#ffffffaa" }}>{finished == null ? `${Math.min(i + 1, steps.length)}/${steps.length}` : "✓"}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 3, padding: 16 }}>{steps.map((_, k) => <View key={k} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: k < i || finished != null ? C.green : k === i ? "#fff" : "#ffffff33" }}/>)}</View>
      {finished != null ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
        <Text style={{ fontSize: 72 }}>🎉</Text><Text style={{ ...big, fontSize: 28 }}>{`${r.name} done`}</Text>
        <Text style={{ color: "#ffffffcc", fontSize: 16 }}>{`in ${finished} min`}</Text>
        <Btn title="Close" onPress={() => { onNotice(`${r.icon} ${r.name} done ✓`); onClose(); }}/>
      </View> : !step ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Text style={big}>All steps already done ✓</Text><Btn title="Close" onPress={onClose}/></View> :
        <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 14, justifyContent: "center" }}>
          {!!step.options?.alternate_hand && hand && hand !== "any" && <Text style={{ ...big, color: "#ffd54f", fontSize: 15 }}>{hand === "other" ? "🧠 Today: use your OTHER hand" : "✋ Today: your usual hand"}</Text>}
          <Text style={{ ...big, fontSize: 26 }}>{`${step.essential ? "★ " : ""}${step.title}`}</Text>
          {!!step.detail && <Text style={{ color: "#ffffffbb", textAlign: "center" }}>{step.detail}</Text>}
          {zi >= 0 && <View style={{ alignItems: "center", gap: 4 }}>
            <Text style={{ ...big, fontSize: 34, color: "#80d8ff" }}>{String(zones[zi].label).toUpperCase()}</Text>
            <Text style={{ color: "#ffffffaa" }}>{`${mmss(zoneLeft)} · then ${zones[zi + 1]?.label || "done"}`}</Text></View>}
          {(step.step_type === "timer" || step.step_type === "sides") && total > 0 && <View style={{ alignItems: "center", gap: 8 }}>
            <Text style={{ ...big, fontSize: 64, fontVariant: ["tabular-nums"] }}>{mmss(left)}</Text>
            <View style={{ alignSelf: "stretch", height: 10, borderRadius: 5, backgroundColor: "#ffffff22" }}>
              <View style={{ width: `${Math.min(100, Math.max(0, elapsed / total * 100))}%`, height: 10, borderRadius: 5, backgroundColor: C.green }}/></View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Btn kind="outline" title={paused == null ? "⏸ Pause" : "▶ Resume"} onPress={pause}/><Btn kind="outline" title="+30 s" onPress={() => setExtra(e => e + 30)}/></View>
          </View>}
          {step.step_type === "count" && <View style={{ alignItems: "center", gap: 10 }}>
            <Text style={{ ...big, fontSize: 56 }}>{`${count}${step.count_target ? ` / ${step.count_target}` : ""}`}</Text>
            <View style={{ flexDirection: "row", gap: 10 }}>{[1, 5, step.count_target && step.count_target >= 100 ? 100 : 10].map(n => <Btn key={n} kind="outline" title={`+${n}`} onPress={() => setCount(c => c + Number(n))}/>)}</View>
          </View>}
          {(step.howto as string[] || []).length > 0 && <View style={{ gap: 6, padding: 12, borderRadius: 14, backgroundColor: "#ffffff12" }}>
            {(step.howto as string[]).map((h, k) => <Text key={k} style={{ color: "#fff", lineHeight: 21 }}>{`${k + 1}. ${h}`}</Text>)}</View>}
          <TouchableOpacity onPress={() => setHowto(true)}><Text style={{ color: "#b388ff", textAlign: "center", fontWeight: "800" }}>✨ How to do this well</Text></TouchableOpacity>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
            <Btn title="Done ✓" onPress={() => void next(true)} style={{ flex: 2 }}/>
            <Btn kind="outline" title="Skip" onPress={() => void next(false)} style={{ flex: 1 }}/>
          </View>
        </ScrollView>}
      {howto && step && <HowToSheet api={api} title={String(step.title)} target={{ type: "routine_step", id: String(step.id) }} onClose={() => setHowto(false)} onNotice={onNotice}/>}
    </View>
  </Modal>;
}

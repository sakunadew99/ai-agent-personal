/** Life coach cards: journal suggestions ("Things I noticed"), think-it-through (WOOP / 5 whys), weekly patterns, routine templates. */
import React, { useEffect, useState } from "react";
import { Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { Btn, C, Card, Chips, Kicker, Muted } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const msg = (r: unknown) => (r instanceof Error ? r.message : "Something went wrong");

/** Under a saved journal page: suggested tasks, habits, routines and screens. Nothing is added until you tap ＋. */
export function JournalSuggestions({ api, day, firstProblem, onOpen, onNotice, onError }: { api: Api; day: string; firstProblem?: string;
  onOpen?: (t: string) => void; onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [v, setV] = useState<Row | null>(null); const [gone, setGone] = useState<string[]>([]); const [think, setThink] = useState(false);
  useEffect(() => { setV(null); setGone([]); api<Row>(`/lifecoach/journal/${day}`).then(setV).catch(() => setV(null)); }, [api, day]);
  if (!v || !(v.suggestions as Row[]).length) return firstProblem ? <Btn kind="outline" title="🧩 Think a problem through" onPress={() => setThink(true)}/> : null;
  const done = (c: Row) => setGone(g => [...g, String(c.title)]);
  const add = (c: Row) => {
    const p = c.kind === "task" ? api("/tasks", "POST", { title: c.title, priority: "medium", ...(c.due_at ? { due_at: c.due_at } : {}) })
      : c.kind === "habit" ? api("/habits", "POST", { name: String(c.title).slice(0, 200) })
      : c.kind === "routine" ? api(`/routines/templates/${c.template}`, "POST", {})
      : c.kind === "roadmap" ? api("/roadmap/items", "POST", { phase: "now", area: "mind", title: c.title, metric: "manual" }) : null;
    if (c.kind === "open") { onOpen?.(String(c.target)); return; }
    if (p) void p.then(() => { onNotice(`＋ ${c.title}`); done(c); }).catch(e => onError(msg(e)));
  };
  return <Card style={{ gap: 8, borderColor: "#7c4dff" }}>
    <Kicker>✨ THINGS I NOTICED</Kicker>
    {(v.suggestions as Row[]).filter(c => !gone.includes(String(c.title))).map(c => <View key={c.title} style={{ flexDirection: "row", gap: 10, alignItems: "center", padding: 10, borderRadius: 14,
      backgroundColor: c.kind === "care" ? "#ffb30022" : C.panel2 }}>
      <Text style={{ fontSize: 20 }}>{c.icon || "✨"}</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{c.title}</Text>{!!c.why && <Muted small>{c.why}</Muted>}</View>
      {c.kind !== "care" && <View style={{ gap: 4, alignItems: "flex-end" }}>
        <TouchableOpacity onPress={() => add(c)}><Text style={{ color: C.green, fontWeight: "900" }}>{c.kind === "open" ? "Open ›" : "＋ Add"}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => done(c)}><Text style={{ color: C.muted }}>✕</Text></TouchableOpacity></View>}
    </View>)}
    <Muted small>{v.note}</Muted>
    {!!firstProblem && <Btn kind="outline" title="🧩 Think a problem through" onPress={() => setThink(true)}/>}
    {think && <ThinkSheet api={api} initial={firstProblem || ""} onClose={() => setThink(false)} onNotice={onNotice} onError={onError}/>}
  </Card>;
}

function ThinkSheet({ api, initial, onClose, onNotice, onError }: { api: Api; initial: string; onClose: () => void; onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [problem, setProblem] = useState(initial); const [method, setMethod] = useState<"woop" | "whys">("woop"); const [out, setOut] = useState<Row | null>(null);
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
      <View style={{ maxHeight: "88%", backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10 }}>
        <Kicker>🧩 THINK IT THROUGH</Kicker>
        <TextInput value={problem} onChangeText={setProblem} multiline placeholder="What's the problem?" placeholderTextColor={C.muted}
          style={{ color: C.text, borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 10, minHeight: 60, textAlignVertical: "top" }}/>
        <Chips options={["woop", "whys"] as const} value={method} onChange={setMethod} labels={{ woop: "🎯 WOOP (wish → plan)", whys: "❓ 5 whys (root cause)" }}/>
        <Btn title="Help me think" disabled={problem.trim().length < 3} onPress={() => void api<Row>("/lifecoach/think", "POST", { problem: problem.trim(), method }).then(setOut).catch(e => onError(msg(e)))}/>
        {out && <ScrollView contentContainerStyle={{ gap: 6 }}>
          {(out.steps as string[]).map((s, k) => <Text key={k} style={{ color: C.text, lineHeight: 21 }}>{`${k + 1}. ${s}`}</Text>)}
          <Text style={{ color: C.green, fontWeight: "900" }}>{`Next step: ${out.next_step}`}</Text>
          <Btn kind="outline" title="＋ Add the next step as a task" onPress={() => void api("/tasks", "POST", { title: String(out.next_step).slice(0, 200), priority: "high" })
            .then(() => { onNotice("＋ Added"); onClose(); }).catch(e => onError(msg(e)))}/>
        </ScrollView>}
        <TouchableOpacity onPress={onClose}><Text style={{ color: C.muted, textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

/** This week's patterns, each with one small experiment you can add to your roadmap. */
export function PatternsCard({ api, onNotice, onError }: { api: Api; onNotice: (m: string) => void; onError: (m: string) => void }) {
  const [p, setP] = useState<Row[] | null>(null); const [added, setAdded] = useState<string[]>([]);
  useEffect(() => { api<Row>("/lifecoach/patterns").then(x => setP(x.patterns as Row[])).catch(() => setP([])); }, [api]);
  if (!p) return null;
  return <Card style={{ gap: 8 }}>
    <Kicker>🔎 PATTERNS THIS WEEK</Kicker>
    {!p.length ? <Muted small>Not enough data yet: keep logging your journal mood, sleep, workouts and tasks, and patterns will show here.</Muted>
      : p.map(x => <View key={x.text} style={{ gap: 4, padding: 10, borderRadius: 14, backgroundColor: C.panel2 }}>
        <Text style={{ color: C.text, fontWeight: "800" }}>{`${x.icon} ${x.text}`}</Text>
        <Text style={{ color: C.green }}>{`🧪 Try: ${x.experiment}`}</Text>
        {added.includes(String(x.text)) ? <Muted small>Added to your roadmap ✓</Muted>
          : <TouchableOpacity onPress={() => void api("/roadmap/items", "POST", { phase: "now", area: x.area || "mind", title: String(x.experiment).slice(0, 200), metric: "manual" })
            .then(() => { onNotice("🧪 Experiment added to your roadmap"); setAdded(a => [...a, String(x.text)]); }).catch(e => onError(msg(e)))}>
            <Text style={{ color: C.green, fontWeight: "900" }}>＋ Try it next week</Text></TouchableOpacity>}
      </View>)}
  </Card>;
}

/** Ready-made guided routines (brushing, bath, breakfast…): tap to add. */
export function TemplatePicker({ api, onClose, onAdded, onError }: { api: Api; onClose: () => void; onAdded: () => void; onError: (m: string) => void }) {
  const [t, setT] = useState<Row[]>([]);
  useEffect(() => { api<Row[]>("/routines/templates").then(setT).catch(e => onError(msg(e))); }, [api, onError]);
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
      <View style={{ maxHeight: "85%", backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10 }}>
        <Kicker>＋ GUIDED ROUTINES</Kicker>
        <ScrollView contentContainerStyle={{ gap: 8 }}>{t.map(x => <TouchableOpacity key={x.key} onPress={() => void api(`/routines/templates/${x.key}`, "POST", {})
          .then(() => { onAdded(); onClose(); }).catch(e => onError(msg(e)))} style={{ flexDirection: "row", gap: 12, alignItems: "center", padding: 12, borderRadius: 16, backgroundColor: C.panel2 }}>
          <Text style={{ fontSize: 28 }}>{x.icon}</Text>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "900" }}>{`${x.name} · ${x.minutes} min`}</Text><Muted small>{(x.preview as string[]).join(" → ")}</Muted></View>
          <Text style={{ color: C.green, fontWeight: "900" }}>＋</Text></TouchableOpacity>)}</ScrollView>
        <TouchableOpacity onPress={onClose}><Text style={{ color: C.muted, textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

/**
 * Quick wins from the research roadmap (docs/research/life-improvement-roadmap-2026-12.md):
 * - HabitsManager: create / edit / delete habits with an if-then plan ("When I ___, I will ___") as the reminder text.
 * - SnacksCard: three 1-2 minute bursts of vigorous everyday activity a day, tap to log.
 * - SighingDrill: 5 minutes of guided cyclic sighing (two inhales, long exhale).
 * - ShareWeekCard: share your week, or open WhatsApp to one accountability partner (you press send; nothing is sent automatically).
 * Plain code; nothing is sent anywhere except your own records.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Animated, Easing, Linking, ScrollView, Share, Text, TouchableOpacity, Vibration, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { ApiRecord as Row } from "../api";
import { Meter, PALETTE, Segments } from "../charts";
import { hhmm } from "../dates";
import { msg } from "../errors";
import { syncHabitReminders } from "../notify";
import { TimeField } from "../pickers";
import { Badge, Btn, C, Card, Empty, Field, H2, Kicker, Muted, Row as Line, chip } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type Props = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void };
const HABIT_ICONS = ["💪", "📚", "🧘", "💧", "🏃", "🥗", "😴", "🇩🇪", "🇬🇧", "✍️", "🙏", "🚭", "📵", "💊", "🎯"];
const PLAN_EXAMPLES = ["When I finish lunch, I will walk for 10 minutes", "When I sit at my desk, I will open my German cards",
  "When I feel like opening Instagram, I will take 3 slow breaths first"];

// ------------------------------------------------------------------------------------------------ habits

/** Your habits on the Life board: tap Manage to add, edit (with an if-then plan) or delete. */
export function HabitsManager({ api, onError, onNotice, onChanged }: Props & { onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [ov, setOv] = useState<Row | null>(null);
  const [edit, setEdit] = useState<Row | null>(null);
  const load = useCallback(() => { Promise.all([api<Row[]>("/habits"), api<Row>("/life/overview")]).then(([h, o]) => { setRows(h); setOv(o); }).catch(r => onError(msg(r))); }, [api, onError]);
  const changed = () => { load(); onChanged?.(); void syncHabitReminders(api); };
  useEffect(() => { load(); }, [load]);
  const stats: Record<string, Row> = Object.fromEntries(((ov?.habits || []) as Row[]).map(h => [h.id, h]));
  async function save() {
    if (!edit?.name?.trim()) return;
    const body = { name: edit.name.trim(), kind: edit.kind || "build", icon: edit.icon || null, reminder_time: edit.reminder_time ? hhmm(edit.reminder_time) : null,
      target_per_week: edit.target_per_week || null, plan: (edit.plan || "").trim().slice(0, 200) || null };
    try {
      await api(edit.id ? `/habits/${edit.id}` : "/habits", edit.id ? "PATCH" : "POST", body);
      onNotice(edit.id ? "Habit updated" : "Habit created"); setEdit(null); changed();
    } catch (e) { onError(msg(e)); }
  }
  const remove = (h: Row) => Alert.alert("Delete habit?", `“${h.name}” leaves your list; its history stays in reports.`, [{ text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void api(`/habits/${h.id}`, "DELETE").then(changed).catch(e => onError(msg(e))) }]);
  if (!open) return <TouchableOpacity onPress={() => setOpen(true)} activeOpacity={0.85}><Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
    <Text style={{ fontSize: 22 }}>🔁</Text><View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "900" }}>{`Your habits · ${rows.length}`}</Text>
      <Muted small>Add, edit, if-then plans, reminders</Muted></View><Text style={{ color: C.green, fontWeight: "900" }}>Manage ›</Text></Card></TouchableOpacity>;
  return <View style={{ gap: 12 }}>
    <Line><Kicker>🔁 YOUR HABITS</Kicker><View style={{ flex: 1 }}/><Btn kind="link" title="Close" onPress={() => { setOpen(false); setEdit(null); }}/></Line>
    {edit ? <Card accent style={{ gap: 8 }}><Kicker>{edit.id ? "EDIT HABIT" : "NEW HABIT"}</Kicker>
      <Field voice value={edit.name} onChangeText={name => setEdit({ ...edit, name })} placeholder="e.g. Read 20 pages"/>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>{HABIT_ICONS.map(ic => <TouchableOpacity key={ic} onPress={() => setEdit({ ...edit, icon: ic })}
        style={{ width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: edit.icon === ic ? C.green : C.line }}>
        <Text style={{ fontSize: 20 }}>{ic}</Text></TouchableOpacity>)}</ScrollView>
      <Segments options={["build", "avoid"] as const} value={edit.kind || "build"} onChange={kind => setEdit({ ...edit, kind })} labels={{ build: "Build (do it)", avoid: "Avoid" }}/>
      <Kicker>📍 IF-THEN PLAN (WHEN … I WILL …)</Kicker>
      <Field voice value={edit.plan || ""} onChangeText={plan => setEdit({ ...edit, plan })} placeholder="When I ___, I will ___" multiline/>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>{PLAN_EXAMPLES.map(p => <TouchableOpacity key={p} onPress={() => setEdit({ ...edit, plan: p })} style={chip(edit.plan === p)}>
        <Text style={{ color: C.text2, fontSize: 12 }}>{p}</Text></TouchableOpacity>)}</ScrollView>
      <Muted small>A plan tied to a moment roughly doubles the chance you do it (94 studies). It becomes your reminder text.</Muted>
      <TimeField label="Reminder time (optional)" value={edit.reminder_time ? hhmm(edit.reminder_time) : null} allowClear onChange={t => setEdit({ ...edit, reminder_time: t })}/>
      <Muted small>Times per week</Muted>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>{[0, 1, 2, 3, 4, 5, 6, 7].map(x => <TouchableOpacity key={x} style={chip((edit.target_per_week || 0) === x)}
        onPress={() => setEdit({ ...edit, target_per_week: x || null })}><Text style={{ color: C.text }}>{x ? `${x}×` : "daily"}</Text></TouchableOpacity>)}</View>
      <Line><Btn title={edit.id ? "Save" : "Create"} onPress={() => void save()} style={{ flex: 1 }}/><Btn kind="outline" title="Cancel" onPress={() => setEdit(null)} style={{ flex: 1 }}/></Line>
    </Card> : <Btn title="＋ New habit" onPress={() => setEdit({ name: "", kind: "build", icon: "💪" })}/>}
    {rows.map((h, i) => { const s = stats[h.id] || {}; const week = ((s.week || []) as boolean[]).filter(Boolean).length; const target = h.target_per_week || 7;
      return <Card key={h.id} style={{ borderTopWidth: 3, borderTopColor: PALETTE[i % PALETTE.length], gap: 6 }}>
        <Line><Text style={{ fontSize: 22 }}>{h.icon || "•"}</Text><View style={{ flex: 1 }}><H2>{h.name}</H2>
          <Muted small>{`${h.kind === "avoid" ? "Avoid" : "Build"} · ${h.target_per_week ? `${h.target_per_week}× a week` : "daily"}${h.reminder_time ? ` · ⏰ ${hhmm(h.reminder_time)}` : ""}`}</Muted></View>
          {s.streak > 1 && <Badge tone="amber">{`🔥 ${s.streak}`}</Badge>}</Line>
        {!!h.plan && <Text style={{ color: C.text2 }}>{`📍 ${h.plan}`}</Text>}
        <Meter value={(week / target) * 100} right={`${week}/${target} this week`} color={PALETTE[i % PALETTE.length]}/>
        <Line>{s.done_today ? <Badge>✓ done today</Badge> : <Btn title="Done today ✓" onPress={() => void api(`/habits/${h.id}/logs`, "POST", { completed: true })
          .then(() => { onNotice(`${h.icon || "✓"} ${h.name}`); load(); onChanged?.(); }).catch(e => onError(msg(e)))}/>}
          <View style={{ flex: 1 }}/><Btn kind="link" title="Edit" onPress={() => setEdit({ ...h })}/><Btn kind="link" title="Delete" onPress={() => remove(h)}/></Line>
      </Card>; })}
    {!rows.length && !edit && <Empty>No habits yet. Start with one small daily habit and an if-then plan.</Empty>}
  </View>;
}

// ------------------------------------------------------------------------------------------------ exercise snacks

/** Today card: three 1-2 minute bursts (stairs, fast walk, squats). */
export function SnacksCard({ api, onError, onNotice }: Props) {
  const [v, setV] = useState<Row | null>(null);
  useEffect(() => { api<Row>("/snacks/today").then(setV).catch(() => setV(null)); }, [api]);
  if (!v) return null;
  const add = () => void api<Row>("/snacks", "POST").then(r => { setV(r); onNotice(r.points ? `⚡ 3 exercise snacks today! +${r.points} pts` : `⚡ Snack ${r.count}/${r.target}`); })
    .catch(e => onError(msg(e)));
  return <Card style={{ gap: 6 }}>
    <Line><Kicker>{`⚡ EXERCISE SNACKS · ${v.count}/${v.target}`}</Kicker><View style={{ flex: 1 }}/>{v.done && <Badge>✓ done</Badge>}</Line>
    <View style={{ flexDirection: "row", gap: 6 }}>{Array.from({ length: Number(v.target) }, (_, i) => <View key={i} style={{ flex: 1, height: 10, borderRadius: 5,
      backgroundColor: i < Number(v.count) ? C.green : C.panel2 }}/>)}</View>
    <Text style={{ color: C.text }}>{`Next: ${v.idea}`}</Text>
    <Btn title="＋ I did one (1-2 min)" onPress={add}/>
    <Muted small>{`${v.days_met_week}/7 days this week. ${v.why}`}</Muted>
  </Card>;
}

// ------------------------------------------------------------------------------------------------ cyclic sighing

const PHASES = [{ label: "Breathe in (nose)", secs: 2, to: 0.8 }, { label: "A little more in", secs: 1, to: 1 }, { label: "Long, slow breath out (mouth)", secs: 6, to: 0.35 }];

/** 5 minutes of guided cyclic sighing: a circle grows on the two inhales and shrinks on the long exhale. */
export function SighingDrill({ onDone }: { onDone: () => void }) {
  const [left, setLeft] = useState(0);
  const [phase, setPhase] = useState(0);
  const scale = useRef(new Animated.Value(0.35)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = left > 0;
  const step = useCallback((k: number) => {
    const p = PHASES[k % PHASES.length];
    setPhase(k % PHASES.length);
    Vibration.vibrate(15);
    Animated.timing(scale, { toValue: p.to, duration: p.secs * 1000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }).start();
    timer.current = setTimeout(() => step(k + 1), p.secs * 1000);
  }, [scale]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setLeft(x => x - 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  useEffect(() => {
    if (left === 0 && timer.current) { clearTimeout(timer.current); timer.current = null; scale.setValue(0.35); onDone(); }
  }, [left, onDone, scale]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const start = () => { setLeft(300); step(0); };
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setLeft(0); scale.setValue(0.35); };
  return <View style={{ gap: 10, alignItems: "center" }}>
    <View style={{ width: 200, height: 200, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={{ width: 200, height: 200, borderRadius: 100, backgroundColor: `${C.blue}55`, transform: [{ scale }] }}/>
      <Text style={{ position: "absolute", color: C.text, fontWeight: "900", textAlign: "center", paddingHorizontal: 20 }}>{running ? PHASES[phase].label : "Ready"}</Text>
    </View>
    <Text style={{ color: C.text, fontSize: 22, fontWeight: "900" }}>{running ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "5:00"}</Text>
    {running ? <Btn kind="outline" title="Stop" onPress={stop}/> : <Btn title="▶ Start 5 minutes" onPress={start}/>}
    <Muted small>In through the nose, a second short sip of air, then a long slow breath out. Sit or lie down; stop if you feel dizzy.</Muted>
  </View>;
}

// ------------------------------------------------------------------------------------------------ share my week + partner

const PARTNER_KEY = "sakuna.partner";
type Partner = { name: string; phone: string };

/** Share the week's numbers (system share sheet) or open WhatsApp to your accountability partner with the text filled in.
 *  You see the text and press send yourself; the partner's name and number stay on this phone (SecureStore). */
export function ShareWeekCard({ text, onError }: { text: string; onError: (m: string) => void }) {
  const [partner, setPartner] = useState<Partner | null>(null);
  const [edit, setEdit] = useState<Partner | null>(null);
  useEffect(() => { SecureStore.getItemAsync(PARTNER_KEY).then(v => { if (v) setPartner(JSON.parse(v) as Partner); }).catch(() => undefined); }, []);
  const digits = (s: string) => s.replace(/\D/g, "").replace(/^00/, "");
  async function savePartner() {
    if (!edit) return;
    const p = { name: edit.name.trim().slice(0, 40), phone: digits(edit.phone) };
    if (!p.name || p.phone.length < 8 || p.phone.length > 15) { onError("Add a name and the number with country code, e.g. 9477 123 4567"); return; }
    await SecureStore.setItemAsync(PARTNER_KEY, JSON.stringify(p)); setPartner(p); setEdit(null);
  }
  async function forget() { await SecureStore.deleteItemAsync(PARTNER_KEY).catch(() => undefined); setPartner(null); setEdit(null); }
  const whatsapp = () => partner && Linking.openURL(`https://wa.me/${partner.phone}?text=${encodeURIComponent(text)}`).catch(() => onError("Could not open WhatsApp"));
  return <Card style={{ gap: 8 }}>
    <Kicker>📣 SHARE MY WEEK</Kicker>
    <Text style={{ color: C.text2, lineHeight: 20 }}>{text}</Text>
    <Line><Btn title="Share…" onPress={() => void Share.share({ message: text }).catch(() => undefined)} style={{ flex: 1 }}/>
      {partner && <Btn kind="outline" title={`WhatsApp ${partner.name}`} onPress={() => void whatsapp()} style={{ flex: 1 }}/>}</Line>
    {edit ? <View style={{ gap: 6 }}>
      <Field value={edit.name} onChangeText={name => setEdit({ ...edit, name })} placeholder="Partner's name"/>
      <Field value={edit.phone} onChangeText={phone => setEdit({ ...edit, phone })} placeholder="WhatsApp number with country code (94…)" keyboardType="phone-pad"/>
      <Line><Btn title="Save partner" onPress={() => void savePartner()} style={{ flex: 1 }}/>{partner && <Btn kind="danger" title="Remove" onPress={() => void forget()}/>}
        <Btn kind="outline" title="Cancel" onPress={() => setEdit(null)}/></Line>
    </View> : <Btn kind="link" title={partner ? `Partner: ${partner.name} · change` : "＋ Add an accountability partner"} onPress={() => setEdit(partner ? { ...partner } : { name: "", phone: "" })}/>}
    <Muted small>Telling one person your weekly numbers helps you stick to goals (progress reported to others had a bigger effect in a 138-study review). WhatsApp opens with the text filled in; you press send.</Muted>
  </Card>;
}

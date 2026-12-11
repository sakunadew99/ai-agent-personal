import React, { useCallback, useEffect, useState } from "react";
import { Switch, Text, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { ApiRecord as Row } from "../api";
import { openInApp } from "../browser";
import { Btn, C, Card, chip, Field, Kicker, Muted, Row as Line } from "../ui";
import { msg } from "../errors";
import { AlarmNative, prepareMorning } from "../alarm";
import { Shield, defaultMark, errorText, parseLists, type BlockList } from "../shield";
import { scheduleWindDown } from "../notify";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const KEY = "sakuna.winddown";
const LIST_ID = "list-winddown";
const TINT = "#b48cff";
const YOUTUBE = ["com.google.android.youtube", "com.google.android.apps.youtube.music"];
type Cfg = { on: boolean; hard: boolean; youtube: boolean; start?: string; wake?: string };
const toMin = (s: string) => { const [h, m] = s.split(":").map(Number); return (h % 24) * 60 + (m % 60); };

/** Tomorrow's alarm (if one rings in the next 36 hours) as HH:MM, so bedtime can count back from it. */
function alarmWake(): string | null {
  try {
    const st = AlarmNative?.getStatus();
    if (!st?.nextAt || st.nextAt - Date.now() > 36 * 3600_000) return null;
    return new Date(st.nextAt).toTimeString().slice(0, 5);
  } catch { return null; }
}

/** Shield's "🌙 Wind-down" schedule: distracting apps paused (or blocked) from wind-down start until wake-up. */
async function applyShield(cfg: Cfg, start: string, wake: string): Promise<void> {
  if (!Shield) throw new Error("Wind-down mode needs the Android app");
  if (!cfg.on) { if (parseLists(Shield.getLists()).some(l => l.id === LIST_ID)) Shield.deleteList(LIST_ID); return; }
  const marks = Shield.getAppMarks();
  const apps = (await Shield.getInstalledApps()).filter(a => (marks[a.packageName] ?? defaultMark(a.category)) === "distracting")
    .map(a => a.packageName).filter(p => cfg.youtube ? !YOUTUBE.includes(p) : true);
  const list: BlockList = { id: LIST_ID, name: "🌙 Wind-down", mode: "schedule", schedule: { days: [1, 2, 3, 4, 5, 6, 7], start: toMin(start), end: toMin(wake) },
    apps, domains: [], keywords: [], newApps: false, newAppsSince: 0, adult: false, purchases: false, unsupportedBrowsers: false, shorts: true, pause: !cfg.hard };
  Shield.saveList(JSON.stringify(list));
}

/**
 * Wind-down: the 30 minutes before bed. Tonight's sleep music and Sinhala sleep affirmation, tomorrow's first task (shown on
 * the alarm screen), a short checklist, and Wind-down mode: Shield pauses distracting apps until wake-up + a nightly reminder.
 * compact (Today board): only shows in the evening.
 */
export function WindDownCard({ api, onError, onNotice, compact }: { api: Api; onError: (m: string) => void; onNotice?: (m: string) => void; compact?: boolean }) {
  const [v, setV] = useState<Row | null>(null); const [cfg, setCfg] = useState<Cfg>({ on: false, hard: false, youtube: true });
  const [title, setTitle] = useState(""); const [ticks, setTicks] = useState<number[]>([]); const [open, setOpen] = useState(!compact);
  const load = useCallback(() => {
    const w = alarmWake();
    api<Row>(`/winddown${w ? `?wake=${w}` : ""}`).then(setV).catch(e => onError(msg(e)));
  }, [api, onError]);
  useEffect(() => { load(); SecureStore.getItemAsync(KEY).then(s => { if (s) setCfg(c => ({ ...c, ...JSON.parse(s) })); }).catch(() => undefined); }, [load]);
  const save = useCallback(async (next: Cfg, start: string, wake: string, quiet = false) => {
    try {
      await applyShield(next, start, wake);
      await scheduleWindDown(next.on ? start : null);
      const stored = { ...next, start, wake };
      await SecureStore.setItemAsync(KEY, JSON.stringify(stored)); setCfg(stored);
      if (!quiet) onNotice?.(next.on ? `🌙 Wind-down mode on: ${start} → ${wake}` : "Wind-down mode off");
    } catch (e) { onError(errorText(e)); }
  }, [onError, onNotice]);
  // Bedtime moved (new alarm, new profile time)? Move the Shield schedule and the reminder with it.
  useEffect(() => { if (v && cfg.on && (cfg.start !== v.start || cfg.wake !== v.wake)) void save(cfg, String(v.start), String(v.wake), true); }, [v, cfg, save]);
  if (!v || (compact && !v.evening)) return null;
  const pickFirst = (id: string | null) => void api<Row>("/winddown/first", "PUT", { task_id: id }).then(() => { load(); void prepareMorning(api, true);
    onNotice?.(id ? "⏰ It'll be first on your alarm screen" : "Cleared"); }).catch(e => onError(msg(e)));
  const addFirst = () => {
    const t = title.trim(); if (!t) return;
    const due = new Date(`${v.tomorrow}T09:00:00`).toISOString();
    void api<Row>("/tasks", "POST", { title: t, due_at: due, priority: "high" }).then(task => { setTitle(""); pickFirst(String(task.id)); }).catch(e => onError(msg(e)));
  };
  const mins = Number(v.minutes_to_start);
  const when = v.in_window ? "Wind-down time now" : mins < 180 ? `Starts in ${Math.floor(mins / 60) ? `${Math.floor(mins / 60)} h ` : ""}${mins % 60} min` : `Starts ${v.start}`;
  const music = v.tonight.music as Row | null; const aff = v.tonight.affirmation as Row | null;
  return <Card style={{ gap: 10, borderColor: TINT }}>
    <TouchableOpacity onPress={() => setOpen(o => !o)}>
      <Kicker>{`🌙 WIND-DOWN · ${when.toUpperCase()}`}</Kicker>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 18 }}>{`${v.start} wind down · ${v.bedtime} bed · ${v.wake} up ${open ? "▲" : "▼"}`}</Text>
      <Muted small>{`Bedtime from ${v.bed_from}.`}</Muted>
    </TouchableOpacity>
    {open && <>
      <Line>
        {music && <Btn title="▶ Sleep music" onPress={() => openInApp(String(music.url), "Sleep music")} style={{ flex: 1 }}/>}
        {aff && <Btn kind="outline" title="🪷 සිංහල" onPress={() => openInApp(String(aff.url), "සිංහල affirmations")} style={{ flex: 1 }}/>}
      </Line>
      {music && <Muted small>{`Tonight: ${music.title}${aff ? ` · ${aff.title}` : ""}`}</Muted>}
      <View style={{ padding: 12, borderRadius: 14, backgroundColor: TINT + "22", gap: 2 }}>
        <Text style={{ color: C.text, fontSize: 17, fontWeight: "800", lineHeight: 26 }}>{v.tonight.text.si}</Text><Muted small>{v.tonight.text.en}</Muted>
      </View>
      <Kicker>⏰ TOMORROW'S FIRST TASK</Kicker>
      {v.first ? <Line><Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{`🎯 ${v.first.title}`}</Text><Btn kind="link" title="Change" onPress={() => pickFirst(null)}/></Line>
        : <>
          {(v.tasks as Row[]).length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{(v.tasks as Row[]).map(t =>
            <TouchableOpacity key={t.id} onPress={() => pickFirst(String(t.id))} style={chip(false, TINT)}>
              <Text style={{ color: C.text, fontSize: 12, fontWeight: "700" }}>{`${t.due ? `${t.due} ` : ""}${t.title}`}</Text></TouchableOpacity>)}</View>}
          <Line><View style={{ flex: 1 }}><Field value={title} onChangeText={setTitle} placeholder="Or type tomorrow's first task"/></View><Btn title="Set" onPress={addFirst}/></Line>
          <Muted small>It shows first on the alarm's morning screen.</Muted>
        </>}
      <Kicker>CHECKLIST</Kicker>
      {(v.steps as string[]).map((s, i) => <TouchableOpacity key={s} onPress={() => setTicks(t => t.includes(i) ? t.filter(x => x !== i) : [...t, i])}>
        <Text style={{ color: ticks.includes(i) ? C.muted : C.text, textDecorationLine: ticks.includes(i) ? "line-through" : "none", lineHeight: 24 }}>{`${ticks.includes(i) ? "☑" : "☐"} ${s}`}</Text>
      </TouchableOpacity>)}
      <View style={{ gap: 6, padding: 10, borderRadius: 14, backgroundColor: C.panel2 }}>
        <Line><Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{`Wind-down mode (${v.start} → ${v.wake})`}</Text>
          <Switch value={cfg.on} onValueChange={on => void save({ ...cfg, on }, String(v.start), String(v.wake))}/></Line>
        <Muted small>Shield pauses your distracting apps until wake-up, and a reminder comes at wind-down time.</Muted>
        {cfg.on && <>
          <Line><Text style={{ color: C.text, flex: 1 }}>Block instead of pause</Text><Switch value={cfg.hard} onValueChange={hard => void save({ ...cfg, hard }, String(v.start), String(v.wake))}/></Line>
          <Line><Text style={{ color: C.text, flex: 1 }}>Keep YouTube open for sleep music</Text><Switch value={cfg.youtube} onValueChange={youtube => void save({ ...cfg, youtube }, String(v.start), String(v.wake))}/></Line>
        </>}
      </View>
    </>}
  </Card>;
}

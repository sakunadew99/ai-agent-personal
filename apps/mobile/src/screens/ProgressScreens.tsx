/**
 * "My progress": one page with the Compass areas, Life balance targets (4-week trend), this week's review, HQ numbers
 * and mood patterns (GET /progress/all). Each part opens its full screen. Numbers come from each module's own service.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { Hero, Meter, Ring, StatTile, TileRow } from "../charts";
import { msg } from "../errors";
import { Badge, Btn, C, Card, Empty, Field, Kicker, Muted, Row as Line, Screen } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const STATUS: Record<string, [string, "green" | "amber" | "red" | "muted"]> = {
  done: ["done", "green"], on_track: ["on track", "green"], behind: ["behind", "amber"], no_data: ["no data", "muted"],
  met: ["met", "green"], partial: ["partly", "amber"], zero: ["0 so far", "red"],
};
const h1 = (mins: unknown) => (mins == null ? "—" : `${(Number(mins) / 60).toFixed(1)} h`);

/** Four small bars: three past weeks and this week, scaled to the target. */
function Trend({ values, target }: { values: number[]; target: number }) {
  const top = Math.max(target, ...values, 1);
  return <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3, height: 26 }}>
    {values.map((v, i) => <View key={i} style={{ width: 7, height: Math.max(2, (v / top) * 26), borderRadius: 2,
      backgroundColor: i === values.length - 1 ? (v >= target ? C.green : C.amber) : C.line }}/>)}
  </View>;
}

export function MyProgressScreen({ api, onError, onNotice, onOpen }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onOpen: (t: string) => void }) {
  const [v, setV] = useState<Row | null>(null);
  const load = useCallback(() => { api<Row>("/progress/all").then(setV).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <Screen><Empty>Adding up your week…</Empty></Screen>;
  const c = v.compass as Row | null; const b = v.balance as Row | null; const r = v.review as Row | null; const hq = v.hq as Row | null;
  return <Screen onRefresh={load}>
    <Hero kicker="📈 MY PROGRESS · THIS WEEK" title={c?.overall != null ? `${c.overall}%` : "—"} accent="of your weekly targets"
      sub={c?.message || "Log a few days and your progress appears here."}
      right={r?.score != null ? <Ring value={Number(r.score)} size={84} label={String(r.score)} sub="WEEK SCORE"/> : undefined}/>

    {c && <Card style={{ gap: 8 }}>
      <Kicker>🧭 7 LIFE AREAS</Kicker>
      {(c.areas as Row[]).map(a => { const [label, tone] = STATUS[a.status] || [a.status, "muted"];
        return <TouchableOpacity key={a.key} disabled={!a.open} onPress={() => onOpen(String(a.open))} style={{ gap: 4 }}>
          <Line><Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{`${a.icon} ${a.name}`}</Text><Badge tone={tone}>{label}</Badge></Line>
          <Meter value={Math.min(100, Number(a.percent || 0))} right={a.percent != null ? `${a.percent}%` : "—"} color={a.status === "behind" ? C.amber : C.green}/>
          {a.status === "behind" && <Muted small>{`→ ${a.suggestion}`}</Muted>}
        </TouchableOpacity>; })}
    </Card>}

    {b && <Card style={{ gap: 8 }}>
      <Line><Kicker>{`☀️ BALANCE TARGETS · ${b.met}/${b.total} MET`}</Kicker><View style={{ flex: 1 }}/><Btn kind="link" title="Edit ›" onPress={() => onOpen("Balance")}/></Line>
      {(b.areas as Row[]).map(a => { const [label, tone] = STATUS[a.status] || [a.status, "muted"];
        return <Line key={a.name}>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "700" }}>{a.name}</Text>
            <Muted small>{`${Number(a.actual)} / ${Number(a.target)} ${a.unit || ""}`}</Muted></View>
          <Trend values={(a.trend as number[]).map(Number)} target={Number(a.target)}/><Badge tone={tone}>{label}</Badge>
        </Line>; })}
      {!(b.areas as Row[]).length && <Muted small>No balance areas yet. Tap Edit to set weekly targets.</Muted>}
      {(b.warnings as string[]).map(w => <Muted key={w} small>{`⚠️ ${w}`}</Muted>)}
    </Card>}

    {r && <Card style={{ gap: 8 }}>
      <Line><Kicker>🗓 LAST 7 DAYS</Kicker><View style={{ flex: 1 }}/><Btn kind="link" title="Weekly review ›" onPress={() => onOpen("Review")}/></Line>
      <TileRow>
        <StatTile label="Tasks done" value={String(r.tasks_done ?? 0)} icon="✅"/>
        <StatTile label="Productive" value={h1(r.productive_minutes)} icon="⏱" tone="green"/>
      </TileRow>
      <TileRow>
        <StatTile label="Sleep avg" value={h1(r.sleep_avg_minutes)} icon="😴" tone="violet"/>
        <StatTile label="Time waste" value={h1(r.wasted_minutes)} icon="📱" tone={Number(r.wasted_minutes) > 600 ? "red" : "plain"}/>
      </TileRow>
      {(r.wins as string[]).map(w => <Text key={w} style={{ color: C.text }}>{`✓ ${w}`}</Text>)}
      {(r.fixes as string[]).map(f => <Text key={f} style={{ color: C.amber }}>{`→ ${f}`}</Text>)}
      {!!r.one_change && <Text style={{ color: C.green, fontWeight: "800" }}>{`One change: ${r.one_change}`}</Text>}
    </Card>}

    {hq && (hq.kpis as Row[]).length > 0 && <Card style={{ gap: 8 }}>
      <Line><Kicker>🏢 HQ NUMBERS</Kicker><View style={{ flex: 1 }}/><Btn kind="link" title="Open HQ ›" onPress={() => onOpen("HQ")}/></Line>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{(hq.kpis as Row[]).map(k =>
        <View key={k.key} style={{ width: "31%", padding: 8, borderRadius: 12, backgroundColor: C.panel2, borderWidth: 1, borderColor: k.good ? C.green : C.line }}>
          <Muted small>{`${k.icon} ${k.label}`}</Muted><Text style={{ color: C.text, fontWeight: "900" }} numberOfLines={1}>{k.value}</Text></View>)}</View>
    </Card>}

    <ExperimentCard api={api} onError={onError} onNotice={onNotice}/>
    <MoodPatternsCard api={api}/>
    <Muted small>Looking at your progress regularly is one of the strongest habits for reaching goals (138 studies). Numbers are for tracking, not medical or financial advice.</Muted>
  </Screen>;
}

/** What goes with your better and worse mood days, from your own journal / check-in moods (plain statistics). */
export function MoodPatternsCard({ api }: { api: Api }) {
  const [m, setM] = useState<Row | null>(null);
  useEffect(() => { api<Row>("/mood/patterns").then(setM).catch(() => setM(null)); }, [api]);
  if (!m) return null;
  const trend = (m.trend as Row[]) || [];
  const color = (x: number) => (x >= 4 ? C.green : x >= 3 ? "#e6e15a" : x >= 2 ? C.amber : C.red);
  return <Card style={{ gap: 8 }}>
    <Kicker>{`🙂 MOOD PATTERNS${m.average != null ? ` · AVERAGE ${m.average}/5 OVER ${m.days} DAYS` : ""}`}</Kicker>
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 40 }}>{trend.map(t =>
      <View key={String(t.date)} style={{ flex: 1, height: t.mood == null ? 3 : 8 + (Number(t.mood) - 1) * 8, borderRadius: 2, backgroundColor: t.mood == null ? C.line : color(Number(t.mood)) }}/>)}</View>
    <Muted small>Last 30 days, one bar per day.</Muted>
    {!!m.support && <Text style={{ color: C.amber, fontWeight: "800" }}>{m.support}</Text>}
    {m.need ? <Muted>{m.need}</Muted> : <>
      {(m.lifts as string[]).length > 0 && <Text style={{ color: C.text, fontWeight: "900" }}>What lifts your mood</Text>}
      {(m.lifts as string[]).map(x => <Text key={x} style={{ color: C.text, lineHeight: 20 }}>{x}</Text>)}
      {(m.lowers as string[]).map(x => <Text key={x} style={{ color: C.text2, lineHeight: 20 }}>{x}</Text>)}
      {!(m.lifts as string[]).length && !(m.lowers as string[]).length && <Muted small>No clear pattern yet. Keep rating your mood; patterns need a few weeks.</Muted>}
      {!!m.best_weekday && <Muted small>{`Best day: ${m.best_weekday} · hardest day: ${m.low_weekday}`}</Muted>}
    </>}
    <Muted small>{m.note}</Muted>
  </Card>;
}

/** Weekly experiment: pick one small change, tick it each day, review it after 7 days (keep / tweak / drop). */
export function ExperimentCard({ api, onError, onNotice }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const [v, setV] = useState<Row | null>(null);
  const [own, setOwn] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(() => { api<Row>("/experiment").then(setV).catch(() => setV(null)); }, [api]);
  useEffect(() => { load(); }, [load]);
  if (!v) return null;
  const run = (p: Promise<Row>, ok: string) => void p.then(r => { setV(r); onNotice(ok); }).catch(e => onError(msg(e)));
  const startIt = (title: string, why?: string | null) => run(api<Row>("/experiment", "POST", { title, why: why || null, target_days: 5 }), "🧪 Experiment started: 7 days");
  const a = v.active as Row | null;
  const finish = (verdict: string, make_habit = false) => run(api<Row>("/experiment/finish", "POST", { verdict, note: note.trim() || null, make_habit }),
    make_habit ? "🔁 Kept and added to your habits" : "✓ Experiment reviewed");
  return <Card style={{ gap: 8 }}>
    <Kicker>{a ? `🧪 THIS WEEK'S EXPERIMENT · DAY ${a.day}/7` : "🧪 TRY ONE SMALL EXPERIMENT THIS WEEK"}</Kicker>
    {a ? <>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 16 }}>{a.title}</Text>
      {!!a.why && <Muted small>{`Why: ${a.why}`}</Muted>}
      <View style={{ flexDirection: "row", gap: 6 }}>{(a.week as Row[]).map((d, i) =>
        <View key={String(d.date)} style={{ flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: 10, backgroundColor: d.done ? C.green : d.done === false ? `${C.red}33` : C.panel2 }}>
          <Text style={{ color: d.done ? C.greenDark : C.muted, fontWeight: "800", fontSize: 12 }}>{`D${i + 1}`}</Text></View>)}</View>
      <Muted small>{`${a.done_days} of ${a.target_days} days done`}</Muted>
      {!a.over && <Line>
        <Btn title={a.checked_today ? "✓ Done today" : "Did it today ✓"} kind={a.checked_today ? "outline" : "primary"} style={{ flex: 1 }}
          onPress={() => run(api<Row>("/experiment/check", "POST", { done: true }), "🧪 Ticked")}/>
        {a.checked_today !== false && <Btn kind="outline" title="Not today" onPress={() => run(api<Row>("/experiment/check", "POST", { done: false }), "Noted, tomorrow counts too")}/>}
      </Line>}
      {(a.numbers as Row[]).map(n => <Line key={n.key}><Text style={{ color: C.text2, flex: 1 }}>{n.label}</Text>
        <Text style={{ color: n.moved === "better" ? C.green : n.moved === "worse" ? C.amber : C.text, fontWeight: "800" }}>{`${n.before}${n.unit} → ${n.during}${n.unit}`}</Text></Line>)}
      {(a.over || a.day >= 7) && <View style={{ gap: 6 }}>
        <Text style={{ color: C.text, fontWeight: "900" }}>How did it go?</Text>
        <Field value={note} onChangeText={setNote} placeholder="One line: what you noticed (optional)"/>
        <Line><Btn title="Keep it" style={{ flex: 1 }} onPress={() => finish("keep", true)}/><Btn kind="outline" title="Tweak" onPress={() => finish("tweak")}/>
          <Btn kind="outline" title="Drop" onPress={() => finish("drop")}/></Line>
        <Muted small>Keep adds it to your habits. Tweak or drop just saves the result.</Muted>
      </View>}
      {!a.over && a.day < 7 && <Btn kind="link" title="Stop early" onPress={() => finish("drop")}/>}
    </> : <>
      {(v.suggestions as Row[]).map(s => <TouchableOpacity key={s.title} onPress={() => startIt(String(s.title), s.why)}
        style={{ padding: 10, borderRadius: 14, backgroundColor: C.panel2, gap: 2 }}>
        <Text style={{ color: C.text, fontWeight: "800" }}>{`${s.icon} ${s.title}`}</Text>
        {!!s.why && <Muted small>{s.why}</Muted>}
        <Text style={{ color: C.green, fontWeight: "800", fontSize: 12 }}>Start this ›</Text></TouchableOpacity>)}
      <Line><View style={{ flex: 1 }}><Field value={own} onChangeText={setOwn} placeholder="Or your own: e.g. No phone in the first hour"/></View>
        <Btn title="Start" disabled={own.trim().length < 3} onPress={() => { startIt(own.trim()); setOwn(""); }}/></Line>
      {(v.history as Row[]).slice(0, 3).map(h => <Muted key={`${h.start}${h.title}`} small>{`${h.verdict === "keep" ? "✅" : h.verdict === "tweak" ? "🔧" : "✖"} ${h.title} · ${h.done_days}/${h.target_days} days`}</Muted>)}
    </>}
    <Muted small>{v.note}</Muted>
  </Card>;
}

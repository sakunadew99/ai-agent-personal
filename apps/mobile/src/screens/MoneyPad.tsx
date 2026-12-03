/**
 * Money pad: spend / income entry with a calculator keypad, emoji categories, one-tap "your usual", Today / Yesterday,
 * "left to spend today", a no-spend-day button, undo and a coin animation. Plus a money calculator with tools
 * (split, discount & tax, card interest, savings goal, USD↔LKR, hourly rate) and a spending calendar.
 * All maths is plain code on the phone (no eval); saving uses the normal Finance endpoints.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Modal, ScrollView, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { DateField, isoDate } from "../pickers";
import { Bars, SplitBar } from "../charts";
import { budgetCheck } from "../notify";
import { Btn, C, Card, Field, Kicker, Muted } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const msg = (r: unknown) => (r instanceof Error ? r.message : "Something went wrong");
const fmt = (n: number | null | undefined, cur = "LKR") => n == null || !isFinite(Number(n)) ? "—" : `${cur} ${Math.round(Number(n)).toLocaleString()}`;

export const SPEND_CATS: [string, string, string][] = [["food", "🍛", "Food"], ["transport", "🚌", "Transport"], ["housing", "🏠", "Boarding"], ["shopping", "🛍️", "Shopping"],
  ["health", "💊", "Health"], ["education", "🎓", "Learning"], ["subscriptions", "🔁", "Bills & subs"], ["business", "💼", "Business"], ["savings", "🐷", "Savings"], ["other", "📦", "Other"]];
export const INCOME_SRC: [string, string, string][] = [["salary", "💼", "Salary"], ["freelance", "💻", "Freelance"], ["business", "🏪", "Business"], ["other", "🎁", "Other"]];

// ------------------------------------------------------------------ safe calculator (recursive descent; + − × ÷ % and brackets)

export function calc(expr: string): number | null {
  const s = expr.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/,/g, "").replace(/\s+/g, "");
  if (!s || /[^0-9.+\-*/%()]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  type V = { v: number; pct: boolean };
  function factor(): V {
    if (peek() === "-") { i++; const f = factor(); return { v: -f.v, pct: f.pct }; }
    if (peek() === "+") { i++; return factor(); }
    let v: number;
    if (peek() === "(") { i++; v = expr0(); if (peek() !== ")") throw new Error("bracket"); i++; }
    else { const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i)); if (!m) throw new Error("number"); i += m[0].length; v = parseFloat(m[0]); }
    if (peek() === "%") { i++; return { v, pct: true }; }
    return { v, pct: false };
  }
  function term(): number {
    let left = factor(); let v = left.pct ? left.v / 100 : left.v;
    while (peek() === "*" || peek() === "/") {
      const op = s[i++]; const r = factor(); const rv = r.pct ? r.v / 100 : r.v;
      if (op === "/" && rv === 0) throw new Error("zero");
      v = op === "*" ? v * rv : v / rv; left = { v, pct: false };
    }
    return v;
  }
  function expr0(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = s[i++]; const start = i; const r = factor();
      let rv: number;
      if (r.pct && peek() !== "*" && peek() !== "/") rv = v * r.v / 100;          // 1000 + 10% = 1100 (calculator style)
      else { i = start; rv = term(); }
      v = op === "+" ? v + rv : v - rv;
    }
    return v;
  }
  try { const v = expr0(); return i === s.length && isFinite(v) ? Math.round(v * 100) / 100 : null; } catch { return null; }
}

function Keypad({ value, onChange, accent }: { value: string; onChange: (v: string) => void; accent: string }) {
  const keys = [["C", "⌫", "%", "÷"], ["7", "8", "9", "×"], ["4", "5", "6", "−"], ["1", "2", "3", "+"], ["00", "0", ".", "="]];
  const press = (k: string) => {
    if (k === "C") return onChange("");
    if (k === "⌫") return onChange(value.slice(0, -1));
    if (k === "=") { const r = calc(value); if (r != null) onChange(String(r)); return; }
    if ("÷×−+%".includes(k) && (!value || "÷×−+".includes(value.slice(-1)))) return onChange(k === "−" && !value ? "−" : value.slice(0, -1) + (value ? k : ""));
    onChange((value + k).slice(0, 40));
  };
  return <View style={{ gap: 6 }}>{keys.map(row => <View key={row.join()} style={{ flexDirection: "row", gap: 6 }}>{row.map(k => {
    const op = "÷×−+=%".includes(k) || k === "C" || k === "⌫";
    return <TouchableOpacity key={k} onPress={() => press(k)} activeOpacity={0.7}
      style={{ flex: 1, height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: k === "=" ? accent : op ? C.panel2 : C.panel, borderWidth: 1, borderColor: C.line }}>
      <Text style={{ color: k === "=" ? "#fff" : op ? accent : C.text, fontSize: 20, fontWeight: "800" }}>{k}</Text></TouchableOpacity>; })}</View>)}</View>;
}

// ------------------------------------------------------------------ money pad

export function MoneyPad({ api, onError, onNotice, onSaved }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onSaved: () => void }) {
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [expr, setExpr] = useState("");
  const [cat, setCat] = useState("food"); const [src, setSrc] = useState("salary");
  const [day, setDay] = useState(isoDate(new Date())); const [note, setNote] = useState("");
  const [picks, setPicks] = useState<Row[]>([]); const [t, setT] = useState<Row | null>(null);
  const [last, setLast] = useState<{ kind: string; id: string; text: string } | null>(null);
  const [calcOpen, setCalcOpen] = useState(false); const [cal, setCal] = useState(false); const [busy, setBusy] = useState(false);
  const [dashDay, setDashDay] = useState(isoDate(new Date())); const [dashKey, setDashKey] = useState(0);
  const coin = useRef(new Animated.Value(0)).current;
  const load = useCallback(() => {
    api<Row[]>("/finance/quick-picks").then(setPicks).catch(() => undefined);
    api<Row>("/finance/today").then(setT).catch(() => undefined);
  }, [api]);
  useEffect(() => { load(); }, [load]);
  const cur = String(t?.currency || "LKR");
  const value = calc(expr);
  const accent = kind === "expense" ? "#ef5350" : "#00c853";
  const when = (d: string) => { const now = new Date(); const x = new Date(`${d}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:00`); return x.toISOString(); };
  const pop = () => { coin.setValue(0); Animated.timing(coin, { toValue: 1, duration: 900, useNativeDriver: true }).start(); };
  async function save(amount: number, k: "expense" | "income", category: string, text: string) {
    if (!(amount > 0)) { onError("Enter an amount above 0"); return; }
    setBusy(true);
    try {
      const body = k === "expense" ? { amount, currency: cur, category, scope: "personal", record_kind: "actual", spent_at: when(day), ...(text ? { notes: text } : {}) }
        : { amount, currency: cur, source: category, record_kind: "actual", received_at: when(day), ...(text ? { notes: text } : {}) };
      const row = await api<Row>(k === "expense" ? "/finance/expenses" : "/finance/income", "POST", body);
      if (row?.queued) { onNotice(`📴 Saved on this phone: ${k === "expense" ? "−" : "+"}${fmt(amount, cur)} goes to the server when you're online`); setExpr(""); setNote(""); pop(); return; }
      setLast({ kind: k, id: String(row.id), text: `${k === "expense" ? "−" : "+"}${fmt(amount, cur)}` });
      if (k === "expense") void budgetCheck(api);
      setExpr(""); setNote(""); pop(); load(); onSaved(); setDashKey(k => k + 1);
      setTimeout(() => setLast(l => (l?.id === String(row.id) ? null : l)), 8000);
    } catch (e) { onError(msg(e)); } finally { setBusy(false); }
  }
  const undo = () => last && void api(`/finance/entries/${last.kind}/${last.id}`, "DELETE").then(() => { onNotice("↩️ Undone"); setLast(null); load(); onSaved(); setDashKey(k => k + 1); }).catch(e => onError(msg(e)));
  const allowance = t?.allowance_day != null ? Number(t.allowance_day) : null;
  const spentToday = Number(t?.spent_today || 0);
  const leftPct = allowance ? Math.max(0, Math.min(100, (1 - spentToday / allowance) * 100)) : 0;
  const cats = kind === "expense" ? SPEND_CATS : INCOME_SRC;
  const chosen = kind === "expense" ? cat : src;
  const chosenCat = cats.find(c => c[0] === chosen)!;
  return <View style={{ gap: 12 }}>
    {/* today's allowance */}
    {t && <TouchableOpacity onPress={() => setCal(c => !c)} activeOpacity={0.85}><Card style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={{ color: C.text, fontWeight: "900", flex: 1 }}>{allowance != null ? `Left today: ${fmt(Number(t.left_today), cur)}` : `Spent today: ${fmt(spentToday, cur)}`}</Text>
        {t.under_budget_streak > 0 && <Text style={{ color: C.amber, fontWeight: "900" }}>{`🔥 ${t.under_budget_streak}`}</Text>}
        <Text style={{ color: C.muted, marginLeft: 8 }}>{cal ? "▴" : "📅"}</Text></View>
      {allowance != null && <View style={{ height: 10, borderRadius: 5, backgroundColor: C.line }}>
        <View style={{ width: `${leftPct}%`, height: 10, borderRadius: 5, backgroundColor: leftPct > 40 ? C.green : leftPct > 10 ? C.amber : C.red }}/></View>}
      <Muted small>{allowance != null ? `Daily budget ${fmt(allowance, cur)} · spent ${fmt(spentToday, cur)} · this month left ${fmt(Number(t.month_left), cur)}${t.under_budget_streak ? ` · ${t.under_budget_streak} days in a row under budget` : ""}`
        : "Set up your money plan (salary and costs) to get a daily budget."}</Muted>
      {cal && <SpendCalendar t={t} onDay={d => { setDashDay(d); setCal(false); }}/>}
    </Card></TouchableOpacity>}
    {/* the pad */}
    <Card style={{ gap: 10, borderColor: accent }}>
      <View style={{ flexDirection: "row", gap: 6 }}>{(["expense", "income"] as const).map(k => <TouchableOpacity key={k} onPress={() => setKind(k)}
        style={{ flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 14, backgroundColor: kind === k ? (k === "expense" ? "#ef5350" : "#00c853") : C.panel2 }}>
        <Text style={{ color: kind === k ? "#fff" : C.text, fontWeight: "900" }}>{k === "expense" ? "💸 Spent" : "💰 Got"}</Text></TouchableOpacity>)}
        <TouchableOpacity onPress={() => setCalcOpen(true)} style={{ paddingHorizontal: 12, justifyContent: "center", borderRadius: 14, backgroundColor: C.panel2 }}><Text style={{ fontSize: 18 }}>🧮</Text></TouchableOpacity>
      </View>
      <View style={{ alignItems: "flex-end", paddingHorizontal: 6 }}>
        <Text style={{ color: C.muted, fontSize: 14 }} numberOfLines={1}>{expr && value != null && String(value) !== expr ? `${expr} =` : " "}</Text>
        <Text style={{ color: accent, fontSize: 38, fontWeight: "900" }} numberOfLines={1} adjustsFontSizeToFit>{`${kind === "expense" ? "−" : "+"}${cur} ${(value ?? 0).toLocaleString()}`}</Text>
        <Animated.Text pointerEvents="none" style={{ position: "absolute", left: 10, top: 0, fontSize: 34, opacity: coin.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 0] }),
          transform: [{ translateY: coin.interpolate({ inputRange: [0, 1], outputRange: [20, -40] }) }] }}>{kind === "expense" ? "💸" : "🪙"}</Animated.Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{cats.map(([k, icon, label]) => { const on = chosen === k;
        return <TouchableOpacity key={k} onPress={() => (kind === "expense" ? setCat(k) : setSrc(k))}
          style={{ width: "23%", flexGrow: 1, alignItems: "center", paddingVertical: 8, borderRadius: 14, backgroundColor: on ? `${accent}33` : C.panel2, borderWidth: on ? 1.5 : 0, borderColor: accent }}>
          <Text style={{ fontSize: 22 }}>{icon}</Text><Text style={{ color: C.text, fontSize: 11, fontWeight: "700" }} numberOfLines={1}>{label}</Text></TouchableOpacity>; })}</View>
      <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        {[["Today", 0], ["Yesterday", 1]].map(([l, n]) => { const d = new Date(); d.setDate(d.getDate() - Number(n)); const k = isoDate(d);
          return <TouchableOpacity key={String(l)} onPress={() => setDay(k)} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: day === k ? `${accent}33` : C.panel2 }}>
            <Text style={{ color: C.text, fontWeight: "700" }}>{String(l)}</Text></TouchableOpacity>; })}
        <View style={{ flex: 1 }}><DateField value={day} onChange={d => d && setDay(d)}/></View>
      </View>
      <Field voice value={note} onChangeText={setNote} placeholder={kind === "expense" ? "What for? (e.g. Lunch, Bus)" : "From? (e.g. November salary)"}/>
      <Keypad value={expr} onChange={setExpr} accent={accent}/>
      <Btn title={busy ? "Saving…" : `Save ${kind === "expense" ? "−" : "+"}${cur} ${(value ?? 0).toLocaleString()} · ${chosenCat[1]} ${chosenCat[2]}`} disabled={busy || !(value && value > 0)}
        onPress={() => void save(Number(value), kind, chosen, note.trim())}/>
      {last && <TouchableOpacity onPress={undo}><Text style={{ color: C.muted, textAlign: "center" }}>{`Saved ${last.text} · `}<Text style={{ color: C.green, fontWeight: "900" }}>Undo</Text></Text></TouchableOpacity>}
    </Card>
    {/* your usual */}
    {picks.length > 0 && kind === "expense" && <Card style={{ gap: 8 }}><Kicker>⚡ YOUR USUAL · ONE TAP</Kicker>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{picks.map(p => { const icon = SPEND_CATS.find(c => c[0] === p.category)?.[1] || "•";
        return <TouchableOpacity key={`${p.category}-${p.label}-${p.amount}`} onPress={() => void save(Number(p.amount), "expense", String(p.category), String(p.label || ""))}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line }}>
          <Text style={{ color: C.text, fontWeight: "800" }}>{`${icon} ${p.label || p.category} ${Number(p.amount).toLocaleString()}`}</Text>
          <Text style={{ color: C.muted, fontSize: 10 }}>{`×${p.count} lately`}</Text></TouchableOpacity>; })}</View></Card>}
    {t && spentToday === 0 && kind === "expense" && <Btn kind="outline" title="✓ No-spend day so far (check in)" onPress={() => void api("/money/checkin", "POST", { spent: 0, income_action: false })
      .then(() => onNotice("🌱 No-spend day noted (+2 pts)")).catch(e => onError(msg(e)))}/>}
    <DailyDashboard key={`${dashDay}-${dashKey}`} api={api} day={dashDay} onDay={setDashDay} onError={onError}/>
    {calcOpen && <MoneyCalc api={api} cur={cur} onClose={() => setCalcOpen(false)} onUse={v => { setExpr(String(v)); setCalcOpen(false); }}/>}
  </View>;
}

function SpendCalendar({ t, onDay }: { t: Row; onDay?: (d: string) => void }) {
  const days = t.days as Row[]; const a = t.allowance_day != null ? Number(t.allowance_day) : null; const today = String(t.today);
  const pad = (new Date(`${days[0].date}T12:00:00`).getDay() + 6) % 7;
  const color = (d: Row) => { const s = Number(d.spent); if (d.date > today) return C.panel2; if (!s) return "#1b5e20"; if (a == null) return C.blue;
    return s <= a ? C.green : s <= a * 1.5 ? C.amber : C.red; };
  return <View style={{ gap: 4, marginTop: 4 }}>
    <View style={{ flexDirection: "row" }}>{["M", "T", "W", "T", "F", "S", "S"].map((x, i) => <Text key={i} style={{ flex: 1, textAlign: "center", color: C.muted, fontSize: 10 }}>{x}</Text>)}</View>
    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{[...Array(pad).fill(null), ...days].map((d, i) => <View key={i} style={{ width: `${100 / 7}%`, padding: 2 }}>
      {d && <TouchableOpacity disabled={d.date > today || !onDay} onPress={() => onDay?.(String(d.date))} style={{ aspectRatio: 1, borderRadius: 8, backgroundColor: color(d), alignItems: "center", justifyContent: "center", borderWidth: d.date === today ? 2 : 0, borderColor: "#fff" }}>
        <Text style={{ color: "#fff", fontSize: 10, fontWeight: "800" }}>{Number(String(d.date).slice(8))}</Text>
        {Number(d.spent) > 0 && <Text style={{ color: "#ffffffcc", fontSize: 8 }}>{Number(d.spent) >= 1000 ? `${Math.round(Number(d.spent) / 1000)}k` : Math.round(Number(d.spent))}</Text>}</TouchableOpacity>}</View>)}</View>
    <Muted small>Dark green: no spending · green: within your daily budget · amber: a bit over · red: well over. Tap a day for its dashboard.</Muted>
  </View>;
}

// ------------------------------------------------------------------ calculator + money tools

const TOOLS = [["calc", "🧮 Calc"], ["split", "➗ Split"], ["discount", "🏷 Discount"], ["interest", "💳 Interest"], ["goal", "🎯 Goal"], ["fx", "💱 USD"], ["rate", "⏱ My rate"]] as const;

export function MoneyCalc({ api, cur, onClose, onUse }: { api: Api; cur: string; onClose: () => void; onUse: (v: number) => void }) {
  const [tool, setTool] = useState<(typeof TOOLS)[number][0]>("calc");
  const [expr, setExpr] = useState(""); const [tape, setTape] = useState<string[]>([]);
  const [f, setF] = useState<Record<string, string>>({ people: "2", tip: "0", disc: "10", tax: "0", apr: "28", rate: "300", hours: "160" });
  useEffect(() => { api<Row>("/money/million").then(m => m.usd_lkr && setF(x => ({ ...x, rate: String(m.usd_lkr) }))).catch(() => undefined); }, [api]);
  const n = (k: string) => Number(String(f[k] || "").replace(/,/g, "")) || 0;
  const set = (k: string) => (v: string) => setF(x => ({ ...x, [k]: v }));
  const inp = (k: string, label: string) => <View key={k} style={{ flex: 1 }}><Field label={label} value={f[k] || ""} onChangeText={set(k)} keyboardType="decimal-pad"/></View>;
  const out = (label: string, value: string, use?: number) => <View key={label} style={{ flexDirection: "row", alignItems: "center", padding: 10, borderRadius: 12, backgroundColor: C.panel2 }}>
    <Text style={{ color: C.muted, flex: 1 }}>{label}</Text><Text style={{ color: C.text, fontWeight: "900", fontSize: 16 }}>{value}</Text>
    {use != null && use > 0 && <TouchableOpacity onPress={() => onUse(Math.round(use * 100) / 100)}><Text style={{ color: C.green, fontWeight: "900", marginLeft: 10 }}>Use</Text></TouchableOpacity>}</View>;
  let body: React.ReactNode = null;
  if (tool === "calc") {
    const v = calc(expr);
    body = <View style={{ gap: 8 }}>
      <View style={{ alignItems: "flex-end", padding: 10, borderRadius: 14, backgroundColor: C.panel2 }}>
        <Text style={{ color: C.muted }} numberOfLines={1}>{expr || " "}</Text>
        <Text style={{ color: C.text, fontSize: 34, fontWeight: "900" }} numberOfLines={1} adjustsFontSizeToFit>{v == null ? (expr ? "…" : "0") : v.toLocaleString()}</Text></View>
      <Keypad value={expr} onChange={x => { if (x !== expr && calc(expr) != null && x === String(calc(expr))) setTape(tp => [`${expr} = ${x}`, ...tp].slice(0, 8)); setExpr(x); }} accent={C.blue}/>
      {v != null && v > 0 && <Btn title={`Use ${cur} ${v.toLocaleString()} in the pad`} onPress={() => onUse(v)}/>}
      {tape.map((x, i) => <Muted key={i} small>{x}</Muted>)}
    </View>;
  } else if (tool === "split") {
    const total = n("total") * (1 + n("tip") / 100); const per = n("people") > 0 ? total / n("people") : 0;
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("total", `Bill (${cur})`)}{inp("people", "People")}{inp("tip", "Tip / service %")}</View>
      {out("Each person pays", fmt(per, cur), per)}{out("Total with tip", fmt(total, cur))}</View>;
  } else if (tool === "discount") {
    const after = n("price") * (1 - n("disc") / 100); const final = after * (1 + n("tax") / 100);
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("price", `Price (${cur})`)}{inp("disc", "Discount %")}{inp("tax", "Tax %")}</View>
      {out("You pay", fmt(final, cur), final)}{out("You save", fmt(n("price") - after, cur))}</View>;
  } else if (tool === "interest") {
    const bal = n("balance"), r = n("apr") / 100 / 12, pay = n("payment");
    let months = 0, interest = 0, b = bal;
    while (b > 0.5 && months < 600 && pay > b * r) { const i = b * r; interest += i; b = b + i - pay; months++; }
    const never = pay > 0 && pay <= bal * r;
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("balance", `Balance (${cur})`)}{inp("apr", "Interest % / year")}{inp("payment", "Pay / month")}</View>
      {out("Interest this month", fmt(bal * r, cur))}
      {never ? <Text style={{ color: C.red, fontWeight: "800" }}>⚠️ This payment doesn't even cover the interest: the debt never goes down.</Text>
        : pay > 0 && <>{out("Debt-free in", months >= 600 ? "50+ years" : `${months} months`)}{out("Total interest paid", fmt(interest, cur))}</>}
      <Muted small>Paying the full card balance before the due date means no interest at all.</Muted></View>;
  } else if (tool === "goal") {
    const need = Math.max(0, n("target") - n("have")); const months = n("monthly") > 0 ? Math.ceil(need / n("monthly")) : 0;
    const per = n("months_by") > 0 ? need / n("months_by") : 0;
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("target", `Goal (${cur})`)}{inp("have", "Saved so far")}</View>
      <View style={{ flexDirection: "row", gap: 8 }}>{inp("monthly", "I can save / month")}{inp("months_by", "…or in N months")}</View>
      {n("monthly") > 0 && out("You reach it in", `${months} months`)}{per > 0 && out("Save each month", fmt(per, cur))}</View>;
  } else if (tool === "fx") {
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("usd", "USD")}{inp("lkr", "LKR")}{inp("rate", "1 USD = LKR")}</View>
      {n("usd") > 0 && out(`$${n("usd").toLocaleString()} is`, fmt(n("usd") * n("rate"), "LKR"), n("usd") * n("rate"))}
      {n("lkr") > 0 && out(`LKR ${n("lkr").toLocaleString()} is`, `$${(n("lkr") / (n("rate") || 1)).toFixed(2)}`)}
      <Muted small>Rate from the market when available; edit it to match your bank.</Muted></View>;
  } else if (tool === "rate") {
    const hourly = n("hours") > 0 ? n("income") / n("hours") : 0;
    body = <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8 }}>{inp("income", `Monthly income (${cur})`)}{inp("hours", "Work hours / month")}</View>
      {out("You earn per hour", fmt(hourly, cur))}
      {inp("thing", `Something you want to buy (${cur})`)}
      {hourly > 0 && n("thing") > 0 && out("It costs you", `${(n("thing") / hourly).toFixed(1)} hours of work`)}
      <Muted small>Thinking in hours of work makes impulse buys easier to skip.</Muted></View>;
  }
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
      <View style={{ maxHeight: "92%", backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 16, gap: 10 }}>
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }}/>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{TOOLS.map(([k, l]) => <TouchableOpacity key={k} onPress={() => setTool(k)}
          style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, backgroundColor: tool === k ? C.blue : C.panel2 }}>
          <Text style={{ color: tool === k ? "#fff" : C.text, fontWeight: "800", fontSize: 12 }}>{l}</Text></TouchableOpacity>)}</View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 10 }}>{body}</ScrollView>
        <TouchableOpacity onPress={onClose}><Text style={{ color: C.muted, textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

/** Stand-alone calculator button (for other screens). */
export function CalcButton({ api, cur = "LKR" }: { api: Api; cur?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Btn kind="outline" title="🧮 Money calculator" onPress={() => setOpen(true)}/>
    {open && <MoneyCalc api={api} cur={cur} onClose={() => setOpen(false)} onUse={() => setOpen(false)}/>}
  </>;
}



/** 📊 Daily spending dashboard: one day at a glance (budget, comparisons, categories, needs vs wants, hours, week, timeline, insights). */
function DailyDashboard({ api, day, onDay, onError }: { api: Api; day: string; onDay: (d: string) => void; onError: (m: string) => void }) {
  const [v, setV] = useState<Row | null>(null);
  useEffect(() => { api<Row>(`/finance/day?day=${day}`).then(setV).catch(e => onError(msg(e))); }, [api, day, onError]);
  const shift = (n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); const k = isoDate(d); if (k <= isoDate(new Date())) onDay(k); };
  if (!v) return <Card><Muted small>Loading the day…</Muted></Card>;
  const cur = String(v.currency); const spent = Number(v.spent); const a = v.allowance != null ? Number(v.allowance) : null;
  const pct = a ? Math.min(100, spent / a * 100) : 0; const over = a != null && spent > a;
  const cat = (k: string) => SPEND_CATS.find(c => c[0] === k) || INCOME_SRC.find(c => c[0] === k);
  const diff = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n), cur)}`;
  const tile = (label: string, value: string, tone: string) => <View key={label} style={{ width: "48%", flexGrow: 1, padding: 10, borderRadius: 14, backgroundColor: C.panel2, gap: 2 }}>
    <Text style={{ color: C.muted, fontSize: 11, fontWeight: "700" }}>{label}</Text><Text style={{ color: tone, fontWeight: "900", fontSize: 16 }} numberOfLines={1}>{value}</Text></View>;
  return <Card style={{ gap: 10 }}>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <TouchableOpacity onPress={() => shift(-1)} style={{ padding: 6 }}><Text style={{ color: C.text, fontSize: 20, fontWeight: "900" }}>‹</Text></TouchableOpacity>
      <View style={{ flex: 1, alignItems: "center" }}><Kicker>📊 DAILY DASHBOARD</Kicker>
        <Text style={{ color: C.text, fontWeight: "800" }}>{v.is_today ? "Today" : new Date(`${v.date}T12:00:00`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" })}</Text></View>
      <TouchableOpacity onPress={() => shift(1)} disabled={v.is_today} style={{ padding: 6, opacity: v.is_today ? 0.3 : 1 }}><Text style={{ color: C.text, fontSize: 20, fontWeight: "900" }}>›</Text></TouchableOpacity>
    </View>
    {/* hero: spent vs budget */}
    <View style={{ alignItems: "center", gap: 4 }}>
      <Text style={{ color: over ? C.red : C.text, fontSize: 30, fontWeight: "900" }}>{fmt(spent, cur)}</Text>
      <Muted small>{a != null ? `spent of ${fmt(a, cur)} daily budget · ${v.count} item${v.count === 1 ? "" : "s"}` : `spent · ${v.count} item${v.count === 1 ? "" : "s"}`}</Muted>
      {a != null && <View style={{ alignSelf: "stretch", height: 12, borderRadius: 6, backgroundColor: C.line }}>
        <View style={{ width: `${Math.max(2, pct)}%`, height: 12, borderRadius: 6, backgroundColor: over ? C.red : pct > 80 ? C.amber : C.green }}/></View>}
    </View>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {tile("Left", v.left == null ? "—" : fmt(Number(v.left), cur), v.left != null && Number(v.left) < 0 ? C.red : C.green)}
      {tile("Income", fmt(Number(v.income), cur), Number(v.income) > 0 ? C.green : C.muted)}
      {tile("vs yesterday", diff(Number(v.vs_yesterday)), Number(v.vs_yesterday) > 0 ? C.amber : C.green)}
      {tile(`vs usual ${new Date(`${v.date}T12:00:00`).toLocaleDateString([], { weekday: "short" })}`, diff(spent - Number(v.usual_same_weekday)), spent > Number(v.usual_same_weekday) ? C.amber : C.green)}
    </View>
    {(v.insights as string[]).map((x, i) => <Text key={i} style={{ color: C.text, lineHeight: 20 }}>{`• ${x}`}</Text>)}
    {(v.by_category as Row[]).length > 0 && <View style={{ gap: 6 }}>
      <Kicker>WHERE IT WENT</Kicker>
      <SplitBar parts={(v.by_category as Row[]).map(c => ({ label: `${cat(String(c.category))?.[1] || ""} ${cat(String(c.category))?.[2] || c.category}`, value: Number(c.amount) }))} format={n => fmt(n, cur)}/>
      <Muted small>{`Needs ${fmt(Number(v.needs), cur)} · wants ${fmt(Number(v.wants), cur)}`}</Muted>
    </View>}
    {spent > 0 && <View style={{ gap: 4 }}><Kicker>BY HOUR</Kicker>
      <Bars data={(v.by_hour as number[]).map((m, h) => ({ label: h % 6 === 0 ? `${h}` : "", value: Number(m), color: Number(m) > 0 ? C.amber : C.line }))} height={70} format={n => fmt(n, cur)}/></View>}
    <View style={{ gap: 4 }}><Kicker>LAST 7 DAYS</Kicker>
      <Bars data={(v.week as Row[]).map(w => ({ label: new Date(`${w.date}T12:00:00`).toLocaleDateString([], { weekday: "narrow" }), value: Number(w.spent),
        highlight: w.date === v.date, color: a != null && Number(w.spent) > a ? C.red : C.green }))} height={80} goal={a ?? undefined} format={n => fmt(n, cur)}/></View>
    {(v.entries as Row[]).length > 0 && <View style={{ gap: 4 }}><Kicker>TIMELINE</Kicker>
      {(v.entries as Row[]).map(e => <View key={e.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 3 }}>
        <Text style={{ color: C.muted, width: 44, fontVariant: ["tabular-nums"] }}>{e.time}</Text>
        <Text style={{ fontSize: 16 }}>{cat(String(e.category))?.[1] || "•"}</Text>
        <Text style={{ color: C.text, flex: 1 }} numberOfLines={1}>{e.note || cat(String(e.category))?.[2] || e.category}</Text>
        <Text style={{ color: e.kind === "income" ? C.green : C.red, fontWeight: "800" }}>{`${e.kind === "income" ? "+" : "−"}${fmt(Number(e.amount), cur)}`}</Text>
      </View>)}</View>}
  </Card>;
}

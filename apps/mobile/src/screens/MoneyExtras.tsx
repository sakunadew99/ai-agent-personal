/**
 * Money extras for the Spending tab: this month's bills (pre-filled), savings jars, monthly / yearly reports with CSV export,
 * bank statement import (CSV preview → confirm) and the weekly money coach. Plain-code numbers from the server.
 */
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Share, Text, TouchableOpacity, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { readAsStringAsync } from "expo-file-system/legacy";
import type { ApiRecord as Row } from "../api";
import { Bars, SplitBar } from "../charts";
import { Btn, C, Card, Field, Kicker, Muted } from "../ui";
import { SPEND_CATS } from "./MoneyPad";
import { msg } from "../errors";
import { formatMoney } from "../format";
import { isoDay } from "../dates";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type Props = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onChanged?: () => void };
const fmt = (n: unknown, cur = "LKR") => formatMoney(n, cur);
const icon = (c: string) => SPEND_CATS.find(x => x[0] === c)?.[1] || "📦";

// ------------------------------------------------------------------ weekly money coach
export function MoneyCoachCard({ api }: { api: Api }) {
  const [v, setV] = useState<Row | null>(null); const [ai, setAi] = useState(false);
  useEffect(() => { api<Row>(`/finance/coach${ai ? "?ai=true" : ""}`).then(setV).catch(() => setV(null)); }, [api, ai]);
  if (!v) return null;
  return <Card style={{ gap: 6, borderColor: "#7c4dff" }}>
    <Kicker>🧠 YOUR MONEY COACH · LAST 7 DAYS</Kicker>
    {v.ai_text ? <Text style={{ color: C.text, lineHeight: 21 }}>{v.ai_text}</Text> : (v.lines as string[]).map((l, i) => <Text key={i} style={{ color: C.text, lineHeight: 20 }}>{`• ${l}`}</Text>)}
    {!v.ai_text && <Text style={{ color: C.green, fontWeight: "800" }}>{`💡 ${v.tip}`}</Text>}
    {!ai && <TouchableOpacity onPress={() => setAi(true)}><Text style={{ color: "#b388ff", fontWeight: "800" }}>✨ Say it like a coach</Text></TouchableOpacity>}
  </Card>;
}

// ------------------------------------------------------------------ bills
export function BillsCard({ api, onError, onNotice, onChanged }: Props) {
  const [v, setV] = useState<Row | null>(null);
  const load = useCallback(() => { api<Row>("/finance/bills").then(setV).catch(() => setV(null)); }, [api]);
  useEffect(() => { load(); }, [load]);
  if (!v || !(v.bills as Row[]).length) return null;
  const cur = String(v.currency);
  const pay = (b: Row) => Alert.alert(`Paid ${b.name}?`, `Log ${fmt(b.amount, cur)} as paid today. (Sakuna doesn't pay anything; this records what you paid.)`, [{ text: "Cancel", style: "cancel" },
    { text: "Log it", onPress: () => void api("/finance/expenses", "POST", { amount: Number(b.amount), currency: cur, category: b.category, scope: "personal", record_kind: "actual", notes: b.name })
      .then(() => { onNotice(`✓ ${b.name} logged`); load(); onChanged?.(); }).catch(e => onError(msg(e))) }]);
  return <Card style={{ gap: 8 }}>
    <Kicker>{`🧾 BILLS · ${String(v.month).toUpperCase()} · ${fmt(v.unpaid, cur)} TO PAY`}</Kicker>
    {(v.bills as Row[]).map(b => <View key={b.name} style={{ flexDirection: "row", alignItems: "center", gap: 10, opacity: b.paid ? 0.55 : 1 }}>
      <Text style={{ fontSize: 18 }}>{b.kind === "debt" ? "💳" : b.kind === "renewal" ? "🔁" : icon(String(b.category))}</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "800" }}>{b.name}</Text>
        <Muted small>{`${fmt(b.amount, cur)} · ${b.paid ? "paid ✓" : b.overdue ? `⚠️ due ${b.due}` : `due ${b.due}`}`}</Muted></View>
      {!b.paid && <TouchableOpacity onPress={() => pay(b)} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: b.overdue ? C.red : C.green }}>
        <Text style={{ color: "#fff", fontWeight: "900" }}>Paid</Text></TouchableOpacity>}
    </View>)}
  </Card>;
}

// ------------------------------------------------------------------ savings jars (your goals with category "jar")
export function SavingsJars({ api, onError, onNotice }: Props) {
  const [jars, setJars] = useState<Row[]>([]); const [name, setName] = useState(""); const [target, setTarget] = useState("");
  const [adding, setAdding] = useState<string | null>(null); const [amt, setAmt] = useState("");
  const load = useCallback(() => { api<Row[]>("/goals").then(g => setJars((g as Row[]).filter(x => x.category === "jar" && x.status === "active"))).catch(() => undefined); }, [api]);
  useEffect(() => { load(); }, [load]);
  const create = () => void api("/goals", "POST", { title: name.trim(), category: "jar", target_value: Number(target), current_value: 0, unit: "LKR", metric: "manual" })
    .then(() => { setName(""); setTarget(""); onNotice("🫙 Jar created"); load(); }).catch(e => onError(msg(e)));
  const add = (j: Row) => { const n = Number(amt); if (!n) return;
    void api(`/goals/${j.id}`, "PATCH", { current_value: Math.max(0, Number(j.current_value || 0) + n) }).then(() => { setAdding(null); setAmt(""); onNotice(n > 0 ? `🫙 +LKR ${n.toLocaleString()} in ${j.title}` : "Taken out"); load(); }).catch(e => onError(msg(e))); };
  return <Card style={{ gap: 10 }}>
    <Kicker>🫙 SAVINGS JARS</Kicker>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>{jars.map(j => { const pct = Math.min(100, Number(j.current_value || 0) / Math.max(1, Number(j.target_value || 1)) * 100);
      return <TouchableOpacity key={j.id} onPress={() => setAdding(adding === j.id ? null : String(j.id))} style={{ width: "30%", flexGrow: 1, alignItems: "center", gap: 4 }}>
        <View style={{ width: 70, height: 90, borderRadius: 18, borderWidth: 3, borderColor: "#90caf9", overflow: "hidden", justifyContent: "flex-end", backgroundColor: C.panel2 }}>
          <View style={{ height: `${pct}%`, backgroundColor: pct >= 100 ? C.green : "#ffd54f" }}/>
          <Text style={{ position: "absolute", alignSelf: "center", top: 32, color: C.text, fontWeight: "900" }}>{`${Math.round(pct)}%`}</Text></View>
        <Text style={{ color: C.text, fontWeight: "800", fontSize: 12 }} numberOfLines={1}>{j.title}</Text>
        <Muted small>{`${Math.round(Number(j.current_value || 0) / 1000)}k / ${Math.round(Number(j.target_value || 0) / 1000)}k`}</Muted>
      </TouchableOpacity>; })}</View>
    {adding && <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><View style={{ flex: 1 }}><Field value={amt} onChangeText={setAmt} keyboardType="numeric" placeholder="Amount (−500 to take out)"/></View>
      <Btn title="Add" onPress={() => add(jars.find(j => j.id === adding)!)}/></View>}
    <View style={{ flexDirection: "row", gap: 8 }}><View style={{ flex: 1.4 }}><Field value={name} onChangeText={setName} placeholder="New jar (e.g. Laptop)"/></View>
      <View style={{ flex: 1 }}><Field value={target} onChangeText={setTarget} keyboardType="numeric" placeholder="Target"/></View>
      <Btn kind="outline" title="＋" disabled={!name.trim() || !Number(target)} onPress={create}/></View>
    <Muted small>Jars track money you set aside. Move the money yourself (bank or cash); Sakuna never moves it.</Muted>
  </Card>;
}

// ------------------------------------------------------------------ reports + CSV export
export function ReportsCard({ api, onError }: Props) {
  const [period, setPeriod] = useState<"month" | "year">("month"); const [off, setOff] = useState(0); const [v, setV] = useState<Row | null>(null);
  const now = new Date();
  const m = new Date(now.getFullYear(), now.getMonth() + (period === "month" ? off : 0), 1);
  const q = period === "month" ? `period=month&month=${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}` : `period=year&year=${now.getFullYear() + off}`;
  useEffect(() => { setV(null); api<Row>(`/finance/report?${q}`).then(setV).catch(e => onError(msg(e))); }, [api, q, onError]);
  const exportCsv = () => v && void api<Row>(`/finance/export?start=${v.start}&end=${v.end}`).then(r => Share.share({ title: String(r.filename), message: String(r.csv) })).catch(e => onError(msg(e)));
  const cur = String(v?.currency || "LKR");
  return <Card style={{ gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Kicker>📈 REPORT</Kicker><View style={{ flex: 1 }}/>
      {(["month", "year"] as const).map(p => <TouchableOpacity key={p} onPress={() => { setPeriod(p); setOff(0); }} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: period === p ? C.green : C.panel2 }}>
        <Text style={{ color: period === p ? C.greenDark : C.text, fontWeight: "800", textTransform: "capitalize" }}>{p}</Text></TouchableOpacity>)}
      <TouchableOpacity onPress={() => setOff(o => o - 1)} style={{ padding: 4 }}><Text style={{ color: C.text, fontSize: 18 }}>‹</Text></TouchableOpacity>
      <TouchableOpacity onPress={() => setOff(o => Math.min(0, o + 1))} style={{ padding: 4, opacity: off < 0 ? 1 : 0.3 }}><Text style={{ color: C.text, fontSize: 18 }}>›</Text></TouchableOpacity>
    </View>
    {!v ? <Muted small>Adding it up…</Muted> : <>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 17 }}>{v.label}</Text>
      <Text style={{ color: C.text }}>{`Income ${fmt(v.income, cur)} · spent ${fmt(v.spent, cur)} · saved ${fmt(v.saved, cur)}${v.savings_rate != null ? ` (${v.savings_rate}%)` : ""}`}</Text>
      <Muted small>{`${fmt(v.per_day, cur)} a day · ${v.count} items · ${v.no_spend_days} no-spend days`}</Muted>
      {(v.by_category as Row[]).length > 0 && <SplitBar parts={(v.by_category as Row[]).map(c => ({ label: `${icon(String(c.category))} ${c.category}`, value: Number(c.amount) }))} format={n => fmt(n, cur)}/>}
      {period === "year" ? <Bars data={(v.months as Row[]).map(x => ({ label: String(x.label).slice(0, 1), value: Number(x.spent) }))} height={90} format={n => fmt(n, cur)}/>
        : <Bars data={(v.days as Row[]).map((x, i) => ({ label: i % 5 === 0 ? String(i + 1) : "", value: Number(x.spent), color: Number(x.spent) > Number(v.per_day) * 1.5 ? C.amber : C.green }))} height={80} format={n => fmt(n, cur)}/>}
      {(v.biggest as Row[]).slice(0, 3).map((b, i) => <Muted key={i} small>{`${icon(String(b.category))} ${b.date} · ${fmt(b.amount, cur)} ${b.note || b.category}`}</Muted>)}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Btn kind="outline" title="⬇ Export CSV" onPress={exportCsv} style={{ flex: 1 }}/>
        <Btn kind="outline" title="↗ Share summary" onPress={() => void Share.share({ message: String(v.summary) })} style={{ flex: 1 }}/></View>
    </>}
  </Card>;
}

// ------------------------------------------------------------------ bank statement import
export function ImportCard({ api, onError, onNotice, onChanged }: Props) {
  const [pv, setPv] = useState<Row | null>(null); const [skip, setSkip] = useState<Set<number>>(new Set()); const [cats, setCats] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  async function pick() {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["text/csv", "text/comma-separated-values", "text/plain", "*/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.length) return;
      setBusy(true);
      const text = await readAsStringAsync(res.assets[0].uri);
      const out = await api<Row>("/finance/import/preview", "POST", { text });
      setPv(out); setSkip(new Set((out.rows as Row[]).filter(r => r.duplicate).map(r => Number(r.i)))); setCats({});
    } catch (e) { onError(msg(e)); } finally { setBusy(false); }
  }
  const order = SPEND_CATS.map(c => c[0]);
  const cycle = (r: Row) => { if (r.kind !== "expense") return; const curC = cats[r.i] || r.category; setCats(c => ({ ...c, [r.i]: order[(order.indexOf(curC) + 1) % order.length] })); };
  const confirm = () => { if (!pv) return; const rows = (pv.rows as Row[]).filter(r => !skip.has(Number(r.i))).map(r => ({ ...r, category: cats[r.i] || r.category }));
    if (!rows.length) { onError("Nothing selected"); return; }
    setBusy(true); void api<Row>("/finance/import/confirm", "POST", { rows }).then(o => { onNotice(`🏦 Imported ${o.expense} spends and ${o.income} income`); setPv(null); onChanged?.(); })
      .catch(e => onError(msg(e))).finally(() => setBusy(false)); };
  return <Card style={{ gap: 8 }}>
    <Kicker>🏦 IMPORT A BANK STATEMENT (CSV)</Kicker>
    {!pv ? <><Muted small>Export your statement as CSV from your bank's website, then pick it here. You'll check every row before anything is saved.</Muted>
      <Btn kind="outline" title={busy ? "Reading…" : "Pick a CSV file"} disabled={busy} onPress={() => void pick()}/></> : <>
      <Muted small>{`${pv.count} rows · ${pv.duplicates} already in Sakuna (unticked) · tap a category to change it`}</Muted>
      {(pv.rows as Row[]).slice(0, 80).map(r => { const off = skip.has(Number(r.i)); const c = cats[r.i] || r.category;
        return <View key={r.i} style={{ flexDirection: "row", alignItems: "center", gap: 8, opacity: off ? 0.45 : 1 }}>
          <TouchableOpacity onPress={() => setSkip(s => { const n = new Set(s); if (n.has(Number(r.i))) n.delete(Number(r.i)); else n.add(Number(r.i)); return n; })}>
            <Text style={{ fontSize: 18 }}>{off ? "⬜" : "✅"}</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => cycle(r)}><Text style={{ fontSize: 18 }}>{r.kind === "income" ? "💰" : icon(String(c))}</Text></TouchableOpacity>
          <View style={{ flex: 1 }}><Text style={{ color: C.text, fontSize: 12 }} numberOfLines={1}>{r.description || "(no description)"}</Text>
            <Muted small>{`${r.date} · ${r.kind === "income" ? r.category : c}${r.duplicate ? " · duplicate?" : ""}`}</Muted></View>
          <Text style={{ color: r.kind === "income" ? C.green : C.red, fontWeight: "800" }}>{`${r.kind === "income" ? "+" : "−"}${Math.round(Number(r.amount)).toLocaleString()}`}</Text>
        </View>; })}
      <View style={{ flexDirection: "row", gap: 8 }}><Btn title={busy ? "Saving…" : `Import ${(pv.rows as Row[]).length - skip.size} rows`} disabled={busy} onPress={confirm} style={{ flex: 1 }}/>
        <Btn kind="link" title="Cancel" onPress={() => setPv(null)}/></View>
    </>}
  </Card>;
}

/** "Can I afford it?" (plain rules from your money plan, no AI) and "Export to CSV" (Android share sheet: Drive, email, Sheets). */
export function MoneyTools({ api, onError }: { api: Api; onError: (m: string) => void }) {
  const [price, setPrice] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = () => {
    const n = Number(price.replace(/[, ]/g, ""));
    if (!(n > 0)) return;
    setBusy(true);
    void api<Row>(`/money/afford?price=${n}`).then(r => setAnswer(String(r.answer || ""))).catch(e => onError(msg(e))).finally(() => setBusy(false));
  };
  const exportCsv = () => {
    const end = new Date(); const start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
    void api<Row>(`/finance/export.csv?start=${isoDay(start)}&end=${isoDay(end)}&as_json=true`)
      .then(r => Share.share({ title: String(r.filename), message: String(r.csv) })).catch(e => onError(msg(e)));
  };
  return <Card style={{ gap: 8 }}>
    <Kicker>🤔 CAN I AFFORD IT?</Kicker>
    <Field value={price} onChangeText={setPrice} keyboardType="numeric" placeholder="Price, e.g. 85000"/>
    <Btn title="Check" busy={busy} disabled={!price.trim()} onPress={ask}/>
    {!!answer && <Text style={{ color: C.text, lineHeight: 21 }}>{answer}</Text>}
    <Muted small>Plain rules from your money plan: high-interest debt first, then one month of emergency money, then 30% of your free money.</Muted>
    <Kicker>📤 EXPORT</Kicker>
    <Btn kind="outline" title="Share the last 12 months as CSV" onPress={exportCsv}/>
    <Muted small>Opens the share sheet: save it to Drive, email it, or open it in Google Sheets / Excel.</Muted>
  </Card>;
}


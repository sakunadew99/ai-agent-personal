import React, { useEffect, useMemo, useState } from "react";
import { AppState, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import {
  alertsAllowed, bankAlerts, bankApps, canReadAlerts, dismissAlerts, openAccess, parseAlert, setBankApps, suggestApps, type BankAlert, type Parsed,
} from "../bankAlerts";
import { msg } from "../errors";
import { Shield, type AppInfo } from "../shield";
import { Btn, C, Card, chip, Field, Kicker, Muted, Row as Line } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const CATS = [["food", "🍛 Food"], ["transport", "🚌 Transport"], ["shopping", "🛍 Shopping"], ["subscriptions", "📱 Bills & subs"],
  ["health", "💊 Health"], ["housing", "🏠 Boarding"], ["education", "📚 Education"], ["other", "📦 Other"]] as const;
const when = (at: number) => { const d = new Date(at); return `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const fmt = (p: Parsed) => `${p.currency} ${p.amount.toLocaleString(undefined, { minimumFractionDigits: p.amount % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Pick which apps' notifications to read: your bank's app and/or your SMS app. Nothing else is ever read. */
function AppPicker({ chosen, onSave, onCancel }: { chosen: string[]; onSave: (pkgs: string[]) => void; onCancel: () => void }) {
  const [apps, setApps] = useState<AppInfo[] | null>(null); const [q, setQ] = useState(""); const [sel, setSel] = useState<string[]>(chosen);
  useEffect(() => { void (Shield?.getInstalledApps() || Promise.resolve([])).then(setApps).catch(() => setApps([])); }, []);
  const list = useMemo(() => {
    if (!apps) return [];
    const s = q.trim().toLowerCase();
    const likely = new Set(suggestApps(apps).map(a => a.packageName));
    return apps.filter(a => !s || `${a.label} ${a.packageName}`.toLowerCase().includes(s))
      .sort((a, b) => Number(sel.includes(b.packageName)) - Number(sel.includes(a.packageName)) || Number(likely.has(b.packageName)) - Number(likely.has(a.packageName))
        || a.label.localeCompare(b.label)).slice(0, 40);
  }, [apps, q, sel]);
  const flip = (p: string) => setSel(x => x.includes(p) ? x.filter(y => y !== p) : x.length >= 20 ? x : [...x, p]);
  return <View style={{ gap: 8 }}>
    <Field value={q} onChangeText={setQ} placeholder="🔍  Search apps"/>
    {!apps ? <Muted small>Loading your apps…</Muted> : list.map(a => <TouchableOpacity key={a.packageName} onPress={() => flip(a.packageName)}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 }}>
      <Text style={{ color: sel.includes(a.packageName) ? C.green : C.muted, fontSize: 18 }}>{sel.includes(a.packageName) ? "☑" : "☐"}</Text>
      <View style={{ flex: 1 }}><Text style={{ color: C.text, fontWeight: "700" }}>{a.label}</Text><Muted small>{a.packageName}</Muted></View>
    </TouchableOpacity>)}
    <Line style={{ gap: 8 }}><Btn kind="outline" title="Cancel" onPress={onCancel} style={{ flex: 1 }}/>
      <Btn title={`Save (${sel.length})`} onPress={() => onSave(sel)} style={{ flex: 1 }}/></Line>
  </View>;
}

/**
 * Bank alerts -> expenses. With Notification access on, alerts from the apps you picked that mention an amount wait here
 * (on this phone only). Check each one: ✓ saves it as an expense (or income), ✕ forgets it. Nothing is saved by itself.
 */
export function BankAlertsCard({ api, onError, onNotice, onSaved }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void; onSaved?: () => void }) {
  const [items, setItems] = useState<BankAlert[]>(() => bankAlerts());
  const [allowed, setAllowed] = useState(() => alertsAllowed());
  const [apps, setApps] = useState<string[]>(() => bankApps());
  const [picking, setPicking] = useState(false);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  useEffect(() => {
    const s = AppState.addEventListener("change", st => { if (st === "active") { setAllowed(alertsAllowed()); setItems(bankAlerts()); } });
    return () => s.remove();
  }, []);
  const rows = useMemo(() => items.map(a => ({ a, p: parseAlert(a.text) })), [items]);
  useEffect(() => {                                    // alerts with no payment amount in them (e.g. only a balance) are dropped
    const none = rows.filter(r => !r.p).map(r => r.a.id);
    if (none.length) { dismissAlerts(none); setItems(bankAlerts()); }
  }, [rows]);
  if (!canReadAlerts()) return null;
  const forget = (id: string) => { dismissAlerts([id]); setItems(bankAlerts()); };
  const add = (a: BankAlert, p: Parsed, asIncome: boolean) => {
    setBusy(a.id);
    const at = new Date(a.at).toISOString();
    const req = asIncome
      ? api("/finance/income", "POST", { amount: p.amount, currency: p.currency, source: /salary/i.test(a.text) ? "salary" : "other", record_kind: "actual",
          received_at: at, notes: `From ${a.app} alert${p.merchant ? `: ${p.merchant}` : ""}`.slice(0, 200) })
      : api("/finance/expenses", "POST", { amount: p.amount, currency: p.currency, category: cats[a.id] || p.category, scope: "personal", record_kind: "actual",
          merchant: p.merchant, spent_at: at, notes: `From ${a.app} alert`.slice(0, 200) });
    void req.then(() => { forget(a.id); onNotice(asIncome ? `💰 ${fmt(p)} added as income` : `💸 ${fmt(p)} added${p.merchant ? ` · ${p.merchant}` : ""}`); onSaved?.(); })
      .catch(e => onError(msg(e))).finally(() => setBusy(""));
  };
  const waiting = rows.filter((r): r is { a: BankAlert; p: Parsed } => !!r.p).reverse();

  if (picking) return <Card style={{ gap: 8 }}>
    <Kicker>🏦 WHICH APPS SEND YOUR BANK ALERTS?</Kicker>
    <Muted small>Pick your bank's app and/or your SMS app. Sakuna reads nothing else.</Muted>
    <AppPicker chosen={apps} onCancel={() => setPicking(false)} onSave={p => { setApps(setBankApps(p)); setPicking(false); onNotice("Saved. New alerts will wait here for you."); }}/>
  </Card>;

  return <Card style={{ gap: 8 }}>
    <Line><Kicker>{`🏦 BANK ALERTS → EXPENSES${waiting.length ? ` · ${waiting.length} to check` : ""}`}</Kicker></Line>
    {!allowed ? <>
      <Text style={{ color: C.text, lineHeight: 21 }}>Every card payment or transfer alert becomes a ready expense: you just tap ✓. No bank login, no typing.</Text>
      <Btn title="Allow notification access" onPress={openAccess}/>
      <Muted small>In the list, turn on “Sakuna bank alerts”, then come back.</Muted>
    </> : !apps.length ? <>
      <Text style={{ color: C.text, lineHeight: 21 }}>Now pick the apps your bank alerts come from (your bank's app or your SMS app).</Text>
      <Btn title="Pick apps" onPress={() => setPicking(true)}/>
    </> : <>
      {!waiting.length && <Muted small>No new alerts. Your next card payment or transfer will show here.</Muted>}
      {waiting.slice(0, 15).map(({ a, p }) => {
        const income = p.kind === "credit";
        const cat = cats[a.id] || p.category;
        return <View key={a.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line, gap: 6 }}>
          <Text style={{ color: income ? C.green : C.text, fontWeight: "900", fontSize: 16 }}>{`${income ? "💰" : "💸"} ${fmt(p)}${p.merchant ? ` · ${p.merchant}` : ""}`}</Text>
          <Muted small>{`${a.app} · ${when(a.at)}`}</Muted>
          <Text style={{ color: C.text2, fontSize: 12, lineHeight: 17 }} numberOfLines={2}>{a.text}</Text>
          {!income && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{CATS.map(([k, label]) => <TouchableOpacity key={k} onPress={() => setCats(c => ({ ...c, [a.id]: k }))} style={chip(cat === k)}>
            <Text style={{ color: cat === k ? C.green : C.text2, fontSize: 12, fontWeight: "700" }}>{label}</Text></TouchableOpacity>)}</View>}
          <Line style={{ gap: 8, flexWrap: "wrap" }}>
            <Btn title={income ? "✓ Add as income" : "✓ Add expense"} busy={busy === a.id} onPress={() => add(a, p, income)}/>
            {p.kind === "unknown" && <Btn kind="outline" title="💰 It was money in" onPress={() => add(a, p, true)}/>}
            <Btn kind="outline" title="✕ Ignore" onPress={() => forget(a.id)}/>
          </Line>
        </View>;
      })}
      <Line style={{ gap: 8 }}><Btn kind="link" title={`Apps (${apps.length}) ›`} onPress={() => setPicking(true)}/></Line>
    </>}
    <Muted small>Only the apps you pick, only alerts that mention an amount, and never one-time codes. Alerts stay on this phone; only what you confirm is saved. Already logged it by hand? Tap ✕.</Muted>
  </Card>;
}

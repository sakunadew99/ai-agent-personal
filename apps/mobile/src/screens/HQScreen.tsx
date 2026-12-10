/**
 * 🏢 Sakuna HQ: your whole Life OS as a 3D office (Three.js in the WebView the app already has; no new native package).
 * The scene page comes from your server and holds no personal data; this screen sends it your numbers as messages.
 * Tap a room to walk there and open it. Dashboard bar on top, decorations shop, themes, and a 2D lite mode.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Modal, ScrollView, Text, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { WebView as RNWebView } from "react-native-webview";
import { getServerUrl, type ApiRecord as Row } from "../api";
import { Shield } from "../shield";
import { Btn, C, Kicker, Muted } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type WebHandle = { injectJavaScript: (js: string) => void; reload: () => void };
const WebView = RNWebView as unknown as React.ComponentType<{ ref?: React.Ref<WebHandle>; source: { uri: string }; style?: object;
  onMessage?: (e: { nativeEvent: { data: string } }) => void; onError?: () => void; onHttpError?: () => void; [key: string]: unknown }>;
const LITE_KEY = "sakuna.hqLite";
const ROOMS: [string, string, string][] = [["Today", "🛋", "Lobby"], ["Plan", "🗓", "Plan room"], ["Roadmap", "🧭", "War room"], ["Wealth", "🏦", "Vault"],
  ["Gym", "💪", "Gym"], ["Learning", "📚", "Library"], ["Mindset", "🌿", "Zen garden"], ["Sleep", "😴", "Rest pod"], ["Focus", "🛡", "Security"],
  ["Team", "🤖", "AI team"], ["Approvals", "📬", "Mailroom"], ["Dashboard", "📊", "Dashboard"]];

export function HQScreen({ api, onOpen, onError, onNotice }: { api: Api; onOpen: (t: string) => void; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const web = useRef<WebHandle>(null);
  const [d, setD] = useState<Row | null>(null);
  const [ready, setReady] = useState(false);
  const [lite, setLite] = useState(false);
  const [shop, setShop] = useState<Row | null>(null);
  const [dash, setDash] = useState(false);
  const delivered = useRef<Set<string>>(new Set());
  const lastDone = useRef<number | null>(null);
  useEffect(() => { void SecureStore.getItemAsync(LITE_KEY).then(v => setLite(v === "on")).catch(() => undefined); }, []);
  const post = useCallback((m: Row) => web.current?.injectJavaScript(`window.hqReceive && window.hqReceive(${JSON.stringify(m)});true;`), []);
  const load = useCallback(async () => {
    try {
      const [hq, workers] = await Promise.all([api<Row>("/hq"), api<Row>("/workers/today").catch(() => null)]);
      let strict = false; try { strict = !!Shield?.getStatus().strict; } catch { /* not on this phone */ }
      const next = { ...hq, strict, workers: ((workers?.items as Row[]) || []).map(w => ({ icon: w.icon, name: w.name, has_note: !!w.note, unread: w.note?.status === "new" })) };
      setD(next);
      const done = Number(hq.tasks?.done || 0);
      if (lastDone.current != null && done > lastDone.current) post({ type: "celebrate" });
      lastDone.current = done;
      return next;
    } catch (e) { onError(e instanceof Error ? e.message : "Couldn't load HQ"); return null; }
  }, [api, onError, post]);
  useEffect(() => { void load(); const id = setInterval(() => void load(), 60000); return () => clearInterval(id); }, [load]);
  useEffect(() => { if (ready && d) post({ type: "data", data: d }); }, [ready, d, post]);
  useEffect(() => {   // an AI worker walks over with your top nudge (once each)
    if (!ready) return;
    void api<Row>("/nudges").then(n => { const top = (n.nudges as Row[] || [])[0]; if (!top || delivered.current.has(String(top.id))) return;
      delivered.current.add(String(top.id)); post({ type: "deliver", title: `${top.icon} ${top.title}`, target: top.action?.target || "Today" }); }).catch(() => undefined);
  }, [ready, api, post]);
  useEffect(() => { const sub = AppState.addEventListener("change", st => post({ type: "pause", on: st !== "active" })); return () => sub.remove(); }, [post]);
  const open = (t: string) => { if (t === "Dashboard") { setDash(true); return; } onOpen(t); };
  const msg = (e: unknown, f: string) => (e instanceof Error ? e.message : f);
  // tap-to-do from the scene: water is a small, undoable log; finishing a task asks first
  const action = (m: Row) => {
    if (m.action === "water") void api("/water", "POST", { ml: Number(m.ml) || 250 }).then(() => { onNotice("💧 +250 ml logged"); void load(); })
      .catch(e => { post({ type: "water_done", ok: false }); onError(msg(e, "Couldn't log water")); });
    else if (m.action === "approvals") onOpen("Approvals");
    else if (m.action === "task" && m.id) Alert.alert("Mark this done?", String(m.title || ""), [{ text: "Not yet", style: "cancel" },
      { text: "Done ✓", onPress: () => void api(`/tasks/${m.id}/complete`, "PATCH").then(() => void load()).catch(e => onError(msg(e, "Couldn't update the task"))) }]);
  };
  const replay = () => void api<Row>("/hq/replay").then(r => {
    const steps = (r.steps as Row[]) || [];
    if (!steps.length) { onNotice("Not enough this week for a replay yet."); return; }
    if (lite || !ready) { Alert.alert("🎬 Your week", steps.map(s => String(s.caption)).join("\n\n")); return; }
    post({ type: "replay", title: "YOUR WEEK", steps });
  }).catch(e => onError(msg(e, "Couldn't build your week")));
  const onMessage = (e: { nativeEvent: { data: string } }) => {
    let m: Row; try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === "ready") setReady(true);
    else if (m.type === "open") open(String(m.target));
    else if (m.type === "action") action(m);
    else if (m.type === "error") { setLite(true); onNotice("3D isn't available right now, so HQ opened in lite mode."); }
  };
  const toggleLite = () => { const v = !lite; setLite(v); void SecureStore.setItemAsync(LITE_KEY, v ? "on" : "off").catch(() => undefined); };
  const openShop = () => void api<Row>("/hq/shop").then(setShop).catch(e => onError(e instanceof Error ? e.message : "Shop unavailable"));
  const kpis = (d?.kpis as Row[]) || [];
  const lvl = d?.money?.level as Row | undefined;
  return <View style={{ flex: 1, backgroundColor: "#0b1020" }}>
    {/* dashboard bar */}
    <View style={{ padding: 10, gap: 8, backgroundColor: C.bg }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: C.text, fontWeight: "900", fontSize: 16, flex: 1 }} numberOfLines={1}>{`🏢 ${lvl ? `${lvl.name} · level ${lvl.level}` : "Sakuna HQ"}`}</Text>
        <TouchableOpacity onPress={replay} accessibilityLabel="Replay my week"><Text style={{ fontSize: 20 }}>🎬</Text></TouchableOpacity>
        <TouchableOpacity onPress={openShop}><Text style={{ fontSize: 20 }}>🛒</Text></TouchableOpacity>
        <TouchableOpacity onPress={toggleLite}><Text style={{ fontSize: 20 }}>{lite ? "🧊" : "🔋"}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => { void load(); if (!lite) web.current?.reload(); setReady(false); }}><Text style={{ fontSize: 20 }}>↻</Text></TouchableOpacity>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{kpis.map(k => <TouchableOpacity key={k.key} onPress={() => setDash(true)}
        style={{ flexDirection: "row", gap: 4, alignItems: "center", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, backgroundColor: k.good ? `${C.green}22` : `${C.amber}22` }}>
        <Text style={{ fontSize: 12 }}>{k.icon}</Text><Text style={{ color: C.text, fontSize: 12, fontWeight: "800" }}>{k.value}</Text></TouchableOpacity>)}</View>
      {!lite && ready && <Muted small>Tap the water cooler for +250 ml, a task on the lobby whiteboard to finish it, the envelopes for approvals. 🎬 replays your week.</Muted>}
      {lvl?.next_at_usd ? <Muted small>{`Next office: ${lvl.next_name} at $${Number(lvl.next_at_usd).toLocaleString()} net worth · now $${Number(d?.money?.usd || 0).toLocaleString()}`}</Muted> : null}
    </View>
    {lite ? <ScrollView contentContainerStyle={{ padding: 12, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {ROOMS.map(([k, icon, name]) => <TouchableOpacity key={k} onPress={() => open(k)} style={{ width: "31%", flexGrow: 1, aspectRatio: 1, borderRadius: 18, padding: 10,
        backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, justifyContent: "space-between" }}>
        <Text style={{ fontSize: 30 }}>{icon}</Text><Text style={{ color: C.text, fontWeight: "900" }}>{name}</Text>
        <Muted small>{liteStatus(k, d)}</Muted></TouchableOpacity>)}
      <Muted small>Lite mode (2D). Tap 🧊 above to switch back to the 3D office.</Muted>
    </ScrollView>
      : <WebView ref={web} source={{ uri: `${getServerUrl()}/api/v1/hq/scene` }} style={{ flex: 1, backgroundColor: "#0b1020" }} onMessage={onMessage}
        javaScriptEnabled domStorageEnabled originWhitelist={__DEV__ ? ["https://*", "http://*"] : ["https://*"]} onError={() => setLite(true)} onHttpError={() => setLite(true)}
        setSupportMultipleWindows={false} overScrollMode="never"/>}
    {!lite && !ready && <View pointerEvents="none" style={{ position: "absolute", top: 140, left: 0, right: 0, alignItems: "center" }}><Muted>Building your office…</Muted></View>}
    {dash && d && <Dashboard d={d} onClose={() => setDash(false)} onOpen={t => { setDash(false); open(t); }}/>}
    {shop && <Shop api={api} shop={shop} onClose={() => setShop(null)} onChanged={s => { setShop(s); void load(); }} onError={onError} onNotice={onNotice}/>}
  </View>;
}

function liteStatus(k: string, d: Row | null): string {
  if (!d) return "";
  const m = d.money || {}, t = d.tasks || {}, h = d.habits || {};
  return ({ Today: `${t.open_count ?? 0} to do · ${t.done ?? 0} done`, Wealth: m.level ? `${m.level.name}` : "", Approvals: `${d.approvals?.count ?? 0} waiting`,
    Mindset: `🔥 ${h.best_streak ?? 0}${h.wilting ? " · needs care" : ""}`, Sleep: d.sleep?.hours ? `${d.sleep.hours} h` : "—", Gym: `${d.workouts?.week ?? 0}/3 this week`,
    Roadmap: d.roadmap ? `${d.roadmap.phase} ${d.roadmap.done}/${d.roadmap.total}` : "create it", Learning: `${d.learning?.hours_week ?? 0} h this week`,
    Team: `${(d.workers as Row[] || []).filter(w => w.unread).length} new notes`, Focus: d.strict ? "Strict Mode on" : "", Plan: "", Dashboard: "all numbers" } as Record<string, string>)[k] || "";
}

function Dashboard({ d, onClose, onOpen }: { d: Row; onClose: () => void; onOpen: (t: string) => void }) {
  const target: Record<string, string> = { tasks: "Today", water: "Water", sleep: "Sleep", habits: "Board", money: "Wealth", roadmap: "Roadmap", points: "Rewards" };
  const m = d.money || {};
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" }}>
      <View style={{ backgroundColor: "#0d1117", borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10, maxHeight: "88%" }}>
        <Kicker>📊 HQ DASHBOARD</Kicker>
        <ScrollView contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {(d.kpis as Row[]).map(k => <TouchableOpacity key={k.key} onPress={() => onOpen(target[k.key] || "Today")}
            style={{ width: "47%", flexGrow: 1, padding: 14, borderRadius: 16, backgroundColor: "#161b22", gap: 4 }}>
            <Text style={{ color: "#8b949e" }}>{`${k.icon} ${k.label}`}</Text>
            <Text style={{ color: k.good ? "#3fb950" : "#f0883e", fontSize: 24, fontWeight: "900" }}>{k.value}</Text></TouchableOpacity>)}
          <View style={{ width: "100%", padding: 14, borderRadius: 16, backgroundColor: "#161b22", gap: 4 }}>
            <Text style={{ color: "#8b949e" }}>🚀 $1M journey</Text>
            <Text style={{ color: "#58a6ff", fontSize: 20, fontWeight: "900" }}>{`${Number(m.progress_pct || 0).toFixed(2)}% · $${Number(m.usd || 0).toLocaleString()}`}</Text>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: "#30363d" }}><View style={{ width: `${Math.max(1, Math.min(100, Number(m.progress_pct || 0)))}%`, height: 8, borderRadius: 4, backgroundColor: "#58a6ff" }}/></View>
            {m.level && <Muted small>{`Office: ${m.level.name}${m.level.next_name ? ` → ${m.level.next_name} at $${Number(m.level.next_at_usd).toLocaleString()}` : " · top level!"}`}</Muted>}
          </View>
        </ScrollView>
        <TouchableOpacity onPress={onClose}><Text style={{ color: "#8b949e", textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

function Shop({ api, shop, onClose, onChanged, onError, onNotice }: { api: Api; shop: Row; onClose: () => void; onChanged: (s: Row) => void; onError: (m: string) => void; onNotice: (m: string) => void }) {
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
      <View style={{ backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10, maxHeight: "88%" }}>
        <Kicker>{`🛒 OFFICE UPGRADES · ⭐ ${shop.balance} POINTS`}</Kicker>
        <ScrollView contentContainerStyle={{ gap: 8 }}>
          <Kicker>🤖 YOUR ROBOT</Kicker>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{((shop.colors as string[]) || []).map(c => <TouchableOpacity key={c} accessibilityLabel={`Robot colour ${c}`}
            onPress={() => void api<Row>("/hq/avatar", "PUT", { color: c, wear: shop.avatar?.wear || [] }).then(onChanged).catch(e => onError(e instanceof Error ? e.message : "Couldn't change"))}
            style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c, borderWidth: shop.avatar?.color === c ? 3 : 0, borderColor: "#fff" }}/>)}</View>
          {(shop.items as Row[]).filter(i => i.kind === "avatar" && i.owned).length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(shop.items as Row[]).filter(i => i.kind === "avatar" && i.owned).map(i => { const on = ((shop.avatar?.wear as string[]) || []).includes(String(i.key));
              const wear = on ? ((shop.avatar?.wear as string[]) || []).filter(k => k !== i.key) : [...((shop.avatar?.wear as string[]) || []), String(i.key)];
              return <TouchableOpacity key={i.key} onPress={() => void api<Row>("/hq/avatar", "PUT", { color: shop.avatar?.color || "#00c853", wear }).then(onChanged).catch(e => onError(e instanceof Error ? e.message : "Couldn't change"))}
                style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: on ? C.green : C.panel2 }}>
                <Text style={{ color: on ? C.greenDark : C.text, fontWeight: "800" }}>{`${on ? "✓ " : ""}${String(i.name).replace(" for your robot", "")}`}</Text></TouchableOpacity>; })}</View>}
          <Kicker>🏢 SHOP</Kicker>
          {(shop.items as Row[]).map(i => <View key={i.key} style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: C.panel2 }}>
            <Text style={{ color: C.text, fontWeight: "800", flex: 1 }}>{i.name}</Text>
            {i.owned ? <Text style={{ color: C.green, fontWeight: "900" }}>✓ Yours</Text>
              : <TouchableOpacity disabled={shop.balance < i.cost} onPress={() => void api<Row>("/hq/buy", "POST", { item: i.key }).then(s => { onNotice(`🎉 ${i.name} added to your office`); onChanged(s); }).catch(e => onError(e instanceof Error ? e.message : "Couldn't buy"))}
                style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: shop.balance >= i.cost ? C.green : C.line }}>
                <Text style={{ color: shop.balance >= i.cost ? C.greenDark : C.muted, fontWeight: "900" }}>{`⭐ ${i.cost}`}</Text></TouchableOpacity>}
          </View>)}
          <Kicker>🎨 OFFICE THEME</Kicker>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{(shop.themes as string[]).map(t => <TouchableOpacity key={t}
            onPress={() => void api<Row>("/hq/theme", "PUT", { theme: t }).then(onChanged).catch(e => onError(e instanceof Error ? e.message : "Couldn't change"))}
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: shop.theme === t ? C.green : C.panel2 }}>
            <Text style={{ color: shop.theme === t ? C.greenDark : C.text, fontWeight: "800", textTransform: "capitalize" }}>{t}</Text></TouchableOpacity>)}</View>
          <Muted small>Decorations cost points only (earned by tasks, habits, water, workouts…). Your office also grows by itself as your net worth climbs towards $1M.</Muted>
        </ScrollView>
        <Btn kind="link" title="Close" onPress={onClose}/>
      </View>
    </View>
  </Modal>;
}

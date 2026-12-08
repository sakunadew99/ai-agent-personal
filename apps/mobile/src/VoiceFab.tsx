/**
 * 🎙 Voice anywhere: a floating mic on the main screens. Say "Spent 650 on lunch, drank 500 ml water" → the assistant runs
 * the commands (the same rules and approvals as the chat) and a sheet shows the reply with Undo / Approve buttons.
 */
import React, { useState } from "react";
import { ActivityIndicator, Modal, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "./api";
import { C } from "./ui";
import { MicButton } from "./voice";
import { AlarmCard } from "./AlarmCard";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
const ICON: Record<string, string> = { create_task: "✅", add_to_buy_list: "🛒", add_to_wishlist: "✨", log_water: "💧", log_habit: "🔁", complete_task: "☑️",
  create_expense: "💸", log_income: "💰", save_memory: "🧠", create_note: "📝", edit_task: "📆", routine_add_template: "🪥", undo: "↩️", approval: "🛡" };

export function VoiceFab({ api, onError }: { api: Api; onError: (m: string) => void }) {
  const [said, setSaid] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [ans, setAns] = useState<Row | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const send = (text: string) => {
    const t = text.trim(); if (!t) return;
    setSaid(t); setAns(null); setDone({}); setBusy(true);
    void api<Row>("/chat", "POST", { message: t }).then(setAns).catch(e => { onError(e instanceof Error ? e.message : "Couldn't reach the assistant"); setSaid(null); }).finally(() => setBusy(false));
  };
  const act = (k: string, a: Row) => {
    setDone(d => ({ ...d, [k]: "…" }));
    const p = a.st === "completed" ? api("/chat/undo", "POST", { tool: a.tool, ids: a.resource_ids }) : api(`/approvals/${a.approval_id}/approve`, "POST");
    void p.then(() => setDone(d => ({ ...d, [k]: a.st === "completed" ? "undone" : "approved" }))).catch(() => setDone(d => ({ ...d, [k]: "failed" })));
  };
  const actions: Row[] = ans ? [...((ans.actions_completed as Row[]) || []).map((a): Row => ({ ...a, st: "completed" })),
    ...((ans.actions_proposed as Row[]) || []).map((a): Row => ({ ...a, st: "proposed" }))] : [];
  return <>
    <View style={{ position: "absolute", right: 18, bottom: 100, borderRadius: 32, elevation: 6, shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 6 }}>
      <MicButton size={56} onError={onError} onText={send}/>
    </View>
    {said != null && <Modal visible transparent animationType="slide" onRequestClose={() => setSaid(null)}>
      <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" }}>
        <View style={{ backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10 }}>
          <Text style={{ color: C.muted }}>{`🎙 “${said}”`}</Text>
          {busy ? <ActivityIndicator color={C.green}/> : ans && <>
            <Text style={{ color: C.text, lineHeight: 21 }}>{String(ans.reply || "")}</Text>
            {actions.map((a, i) => { const k = String(i); const d = done[k];
              return <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 12, backgroundColor: C.panel2, opacity: d === "undone" ? 0.5 : 1 }}>
                <Text style={{ fontSize: 16 }}>{a.st === "proposed" && d !== "approved" ? "⏳" : ICON[a.tool] || "✓"}</Text>
                <Text style={{ color: C.text, flex: 1 }}>{a.summary}</Text>
                {!d && a.st === "completed" && a.undoable && <TouchableOpacity onPress={() => act(k, a)}><Text style={{ color: C.green, fontWeight: "900" }}>Undo</Text></TouchableOpacity>}
                {!d && a.st === "proposed" && a.approval_id && <TouchableOpacity onPress={() => act(k, a)}><Text style={{ color: C.green, fontWeight: "900" }}>Approve</Text></TouchableOpacity>}
                {!!d && <Text style={{ color: C.muted }}>{d === "undone" ? "undone" : d === "approved" ? "done ✓" : d}</Text>}
              </View>; })}
            {((ans.device_actions as Row[]) || []).map((d, i) => <AlarmCard key={`d${i}`} action={d}/>)}
          </>}
          <TouchableOpacity onPress={() => setSaid(null)}><Text style={{ color: C.muted, textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>}
  </>;
}

/** "✨ How to do this well": steps, time, 2-minute start, best tip, mistakes and a creative way; save as a checklist; 👍/👎. */
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { theme } from "../theme";
import { Btn, C, Kicker, Muted } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;

export function HowToSheet({ api, title, target, onClose, onNotice }: { api: Api; title: string; target?: { type: "task" | "routine_step"; id: string };
  onClose: () => void; onNotice: (m: string) => void }) {
  const [g, setG] = useState<Row | null>(null); const [err, setErr] = useState(""); const [rated, setRated] = useState(false);
  const load = useCallback(() => { setG(null); setErr(""); api<Row>("/lifecoach/howto", "POST", { title, lang: theme().lang === "si" ? "si" : "en" }).then(setG).catch(e => setErr(e instanceof Error ? e.message : "Couldn't load")); }, [api, title]);
  useEffect(() => { load(); }, [load]);
  const feedback = (useful: boolean, style?: "short" | "detailed") => void api("/lifecoach/feedback", "POST", { useful, ...(style ? { style } : {}) })
    .then(() => { setRated(true); if (style) load(); }).catch(() => undefined);
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" }}>
      <View style={{ maxHeight: "88%", backgroundColor: C.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 18, gap: 10 }}>
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }}/>
        <Kicker>✨ HOW TO DO THIS WELL</Kicker>
        <Text style={{ color: C.text, fontWeight: "900", fontSize: 18 }}>{title}</Text>
        {!g && !err && <ActivityIndicator color={C.green}/>}
        {!!err && <Text style={{ color: C.red }}>{err}</Text>}
        {g && <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: `${C.green}22` }}><Text style={{ color: C.text, fontWeight: "800" }}>{`⚡ 2-minute start: ${g.starter}`}</Text></View>
          <Muted small>{`About ${g.minutes} min${g.source === "ai" ? " · AI coach" : " · Sakuna's guide"}`}</Muted>
          {(g.steps as string[]).map((s, k) => <View key={k} style={{ flexDirection: "row", gap: 10 }}><Text style={{ color: C.green, fontWeight: "900", width: 20 }}>{k + 1}</Text><Text style={{ color: C.text, flex: 1, lineHeight: 21 }}>{s}</Text></View>)}
          <Text style={{ color: C.text }}>{`🏆 Best way: ${g.best}`}</Text>
          {(g.mistakes as string[]).length > 0 && <Text style={{ color: C.amber }}>{`⚠️ Avoid: ${(g.mistakes as string[]).join(" · ")}`}</Text>}
          <Text style={{ color: "#b388ff" }}>{`🎨 Creative way: ${g.creative}`}</Text>
          {target && <Btn title={target.type === "task" ? "Save as a checklist on this task" : "Save as this step's how-to"} onPress={() => void api("/lifecoach/howto/save", "POST",
            { target: target.type, id: target.id, steps: g.steps }).then(() => onNotice("✓ Saved")).catch(e => onNotice(e instanceof Error ? e.message : "Couldn't save"))}/>}
          {!rated ? <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Btn kind="outline" title="👍 Useful" onPress={() => feedback(true)}/><Btn kind="outline" title="👎 Not useful" onPress={() => feedback(false)}/>
            <Btn kind="link" title="Shorter" onPress={() => feedback(true, "short")}/><Btn kind="link" title="More detail" onPress={() => feedback(true, "detailed")}/>
          </View> : <Muted small>Thanks: the coach adjusts to you.</Muted>}
        </ScrollView>}
        <TouchableOpacity onPress={onClose}><Text style={{ color: C.muted, textAlign: "center", padding: 6 }}>Close</Text></TouchableOpacity>
      </View>
    </View>
  </Modal>;
}

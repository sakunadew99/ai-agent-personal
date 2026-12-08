/** "⏰ Set alarm" card for alarms the assistant understood ("wake me at 6:30 with 10 squats"). Nothing is set until you tap. */
import React, { useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "./api";
import { AlarmNative, type Alarm, daysText, hhmm, listAlarms, newAlarm, stepsText } from "./alarm";
import { C } from "./ui";

export function AlarmCard({ action, onOpen }: { action: Row; onOpen?: () => void }) {
  const [state, setState] = useState<"" | "set" | "error">("");
  const [err, setErr] = useState("");
  if (action?.type !== "alarm" || !action.alarm) return null;
  const draft: Alarm = { ...newAlarm(), ...(action.alarm as Partial<Alarm>), label: "Set by Sakuna" };
  const set = () => {
    if (!AlarmNative) { setState("error"); setErr("Update the app to use the smart alarm."); return; }
    try {
      const same = listAlarms().find(a => a.hour === draft.hour && a.minute === draft.minute);   // update instead of a duplicate
      AlarmNative.saveAlarm(JSON.stringify(same ? { ...same, ...action.alarm, enabled: true } : draft));
      setState("set");
    } catch (e) { setState("error"); setErr(e instanceof Error ? e.message : "Couldn't set it"); }
  };
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: state === "set" ? C.green : C.amber, backgroundColor: C.glass, marginTop: 6 }}>
    <Text style={{ fontSize: 22 }}>⏰</Text>
    <View style={{ flex: 1 }}>
      <Text style={{ color: C.text, fontWeight: "900" }}>{`${hhmm(draft)} · ${daysText(draft.days)}`}</Text>
      <Text style={{ color: C.muted, fontSize: 12 }}>{state === "set" ? "✓ Alarm set on this phone" : state === "error" ? err : `To stop it: ${stepsText(draft)}`}</Text>
    </View>
    {state === "" && <TouchableOpacity onPress={set} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: C.green }}>
      <Text style={{ color: C.greenDark, fontWeight: "900" }}>Set alarm</Text></TouchableOpacity>}
    {state === "set" && onOpen && <TouchableOpacity onPress={onOpen}><Text style={{ color: C.green, fontWeight: "900" }}>Edit ›</Text></TouchableOpacity>}
  </View>;
}

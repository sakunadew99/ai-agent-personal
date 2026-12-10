/**
 * Recent records of one kind with a delete (🗑) on each row, so a mistake never stays forever.
 * Used by Balance, Mindset, Health, Sleep, Exams, Invest and AI & privacy. Deleting always asks first.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { msg } from "../errors";
import { Btn, C, Card, Kicker, Muted, Row as Line } from "../ui";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;

export function HistoryList({ api, onError, onNotice, onChange, title, path, pick, label, sub, del, refreshKey, confirmTitle = "Delete this entry?",
  confirmNote, action = "Delete", icon = "🗑", limit = 8 }: {
  api: Api; onError: (m: string) => void; onNotice?: (m: string) => void; onChange?: () => void; title: string; path: string;
  pick?: (data: unknown) => Row[]; label: (r: Row) => string; sub?: (r: Row) => string; del: (r: Row) => string; refreshKey?: unknown;
  confirmTitle?: string; confirmNote?: string; action?: string; icon?: string; limit?: number;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [all, setAll] = useState(false);
  const pickRef = useRef(pick); pickRef.current = pick;       // callers pass inline functions: don't refetch on every draw
  const load = useCallback(() => {
    api<unknown>(path).then(d => setRows(pickRef.current ? pickRef.current(d) : (Array.isArray(d) ? d as Row[] : []))).catch(() => setRows([]));
  }, [api, path]);
  useEffect(() => { load(); }, [load, refreshKey]);
  if (!rows || !rows.length) return null;
  const shown = all ? rows : rows.slice(0, limit);
  const remove = (r: Row) => Alert.alert(confirmTitle, [label(r), confirmNote].filter(Boolean).join("\n\n"), [{ text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: () => void api(del(r), "DELETE")
      .then(() => { onNotice?.(action === "Delete" ? "🗑 Deleted" : `✓ ${action}`); load(); onChange?.(); })
      .catch(e => onError(msg(e))) }]);
  return <Card style={{ gap: 2 }}>
    <Kicker>{title}</Kicker>
    {shown.map(r => <Line key={String(r.id)} style={{ paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontWeight: "700" }} numberOfLines={2}>{label(r)}</Text>
        {!!sub && <Muted small>{sub(r)}</Muted>}
      </View>
      <TouchableOpacity onPress={() => remove(r)} accessibilityLabel={`${action}: ${label(r)}`} hitSlop={8} style={{ padding: 6 }}>
        <Text style={{ fontSize: 16 }}>{icon}</Text></TouchableOpacity>
    </Line>)}
    {rows.length > limit && <Btn kind="link" title={all ? "Show less" : `Show all ${rows.length}`} onPress={() => setAll(a => !a)}/>}
  </Card>;
}

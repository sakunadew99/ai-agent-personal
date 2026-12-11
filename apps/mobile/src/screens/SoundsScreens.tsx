import React, { useCallback, useEffect, useState } from "react";
import { Image, Text, TouchableOpacity, View } from "react-native";
import type { ApiRecord as Row } from "../api";
import { openInApp } from "../browser";
import { Btn, C, Card, chip, Empty, Kicker, Muted, Row as Line, Screen } from "../ui";
import { msg } from "../errors";
import { DownloadsCard, NoiseCard } from "./SoundPlayerScreens";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
export type SoundCat = "sleep" | "positive" | "energy" | "si_affirm";
const TINT: Record<SoundCat, string> = { sleep: "#b48cff", positive: "#ffc845", energy: "#ff7a45", si_affirm: "#4fd1c5" };

/** Plays inside Sakuna (Sakuna's player page); the player has a "YouTube app" button too. */
const play = (url: string) => openInApp(url, "Today's sounds");

function VideoRow({ v, onPress }: { v: Row; onPress: () => void }) {
  return <TouchableOpacity onPress={onPress} style={{ flexDirection: "row", gap: 10, alignItems: "center", paddingVertical: 4 }}>
    <Image source={{ uri: String(v.thumb) }} style={{ width: 96, height: 54, borderRadius: 8, backgroundColor: C.panel2 }}/>
    <View style={{ flex: 1 }}>
      <Text numberOfLines={2} style={{ color: C.text, fontWeight: "700" }}>{v.title}</Text>
      <Muted small>{`${v.channel}${v.length ? ` · ${v.length}` : ""}${v.fresh && v.published ? ` · new ${String(v.published).slice(5)}` : ""}`}</Muted>
    </View>
  </TouchableOpacity>;
}

/**
 * Today's sounds: a new pick every day for sleep, positive and energy music and Sinhala affirmations (YouTube's most-played,
 * checked by hand), plus new uploads this week. Opens in YouTube. ♥ keeps one, 🚫 never shows it again.
 */
export function TodaySounds({ api, onError, onNotice, initial, compact }: { api: Api; onError: (m: string) => void; onNotice?: (m: string) => void;
  initial?: SoundCat; compact?: boolean }) {
  const [v, setV] = useState<Row | null>(null); const [cat, setCat] = useState<SoundCat | null>(initial || null);
  const [idx, setIdx] = useState(0); const [favOpen, setFavOpen] = useState(false);
  const load = useCallback(() => { api<Row>("/music/today").then(r => { setV(r); setCat(c => c || (r.order as SoundCat[])[0]); }).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!v || !cat) return compact ? null : <Card><Muted small>Finding today's sounds…</Muted></Card>;
  const c = (v.categories as Record<SoundCat, Row>)[cat];
  const list: Row[] = [c.today, ...(c.more as Row[]), ...(c.fresh as Row[])].filter(Boolean);
  const cur = list[idx % Math.max(1, list.length)];
  const tint = TINT[cat];
  const order = v.order as SoundCat[];
  const like = (x: Row) => void api("/music/favourites", "POST", { id: x.id, title: x.title, channel: x.channel, cat }).then(() => { onNotice?.("Saved to your favourites ♥"); load(); })
    .catch(e => onError(msg(e)));
  const hide = (x: Row) => void api(`/music/hidden/${x.id}`, "POST").then(() => { onNotice?.("Won't show that one again"); setIdx(0); load(); }).catch(e => onError(msg(e)));
  const fav = v.favourites as Row[];
  return <Card style={{ gap: 10, borderColor: tint }}>
    <Kicker>{`🎵 TODAY'S SOUNDS · ${String(v.day).slice(5)}`}</Kicker>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {order.map(k => { const x = (v.categories as Record<SoundCat, Row>)[k];
        return <TouchableOpacity key={k} onPress={() => { setCat(k); setIdx(0); }} style={chip(k === cat, TINT[k])}>
          <Text style={{ color: k === cat ? C.text : C.muted, fontWeight: "700", fontSize: 12 }}>{`${x.icon} ${x.label}`}</Text></TouchableOpacity>; })}
    </View>
    {cur ? <>
      <TouchableOpacity onPress={() => play(String(cur.url))} accessibilityLabel={`Play ${cur.title}`}>
        <Image source={{ uri: String(cur.thumb).replace("mqdefault", "hqdefault") }} style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 14, backgroundColor: C.panel2 }}/>
        <View style={{ position: "absolute", right: 10, bottom: 10, backgroundColor: "#000a", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 }}>
          <Text style={{ color: "#fff", fontWeight: "900" }}>{`▶ ${cur.length || "Play"}`}</Text></View>
      </TouchableOpacity>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 16 }}>{cur.title}</Text>
      <Muted small>{`${cur.channel}${cur.fresh ? " · new this week" : idx === 0 ? " · today's pick" : " · from the best-of list"} · ${c.when}`}</Muted>
      <Line>
        <Btn title="▶ Play" onPress={() => play(String(cur.url))} style={{ flex: 1 }}/>
        <Btn kind="outline" title="↻ Another" onPress={() => setIdx(i => (i + 1) % list.length)}/>
        <Btn kind="outline" title="♥" onPress={() => like(cur)}/>
        <Btn kind="link" title="🚫" onPress={() => hide(cur)}/>
      </Line>
    </> : <Muted small>Nothing to pick here right now.</Muted>}
    {cat === "si_affirm" || cat === "positive" ? <View style={{ padding: 12, borderRadius: 14, backgroundColor: tint + "22", gap: 4 }}>
      <Muted small>TODAY'S AFFIRMATION · SAY IT ALOUD 3 TIMES</Muted>
      <Text style={{ color: C.text, fontSize: 18, fontWeight: "800", lineHeight: 28 }}>{v.affirmation.si}</Text>
      <Muted small>{v.affirmation.en}</Muted>
    </View> : null}
    {!compact && (c.fresh as Row[]).length > 0 && <View style={{ gap: 4 }}>
      <Kicker>NEW THIS WEEK</Kicker>
      {(c.fresh as Row[]).slice(0, 4).map(x => <VideoRow key={x.id} v={x} onPress={() => play(String(x.url))}/>)}
    </View>}
    {!compact && fav.length > 0 && <TouchableOpacity onPress={() => setFavOpen(o => !o)}>
      <Text style={{ color: C.text, fontWeight: "800" }}>{`♥ Your favourites (${fav.length}) ${favOpen ? "▲" : "▼"}`}</Text></TouchableOpacity>}
    {favOpen && fav.map(x => <Line key={x.id}>
      <View style={{ flex: 1 }}><VideoRow v={x} onPress={() => play(String(x.url))}/></View>
      <Btn kind="link" title="✕" onPress={() => void api(`/music/favourites/${x.id}`, "DELETE").then(load).catch(e => onError(msg(e)))}/>
    </Line>)}
    {!compact && <Muted small>{`${v.about}${v.feeds_down ? ` ${v.feeds_down} channel(s) didn't answer; their new videos come back later.` : ""}${v.hidden_count ? ` Hidden: ${v.hidden_count}.` : ""}`}</Muted>}
    {!compact && v.hidden_count > 0 && <Btn kind="link" title="Show hidden videos again" onPress={() => void api("/music/hidden", "DELETE").then(load).catch(e => onError(msg(e)))}/>}
  </Card>;
}

/** Explore → Today's sounds: the full card with every category. */
export function SoundsScreen({ api, onError, onNotice }: { api: Api; onError: (m: string) => void; onNotice: (m: string) => void }) {
  const [k, setK] = useState(0);
  return <Screen onRefresh={() => setK(x => x + 1)}>
    <TodaySounds key={k} api={api} onError={onError} onNotice={onNotice}/>
    <NoiseCard onError={onError}/>
    <DownloadsCard key={`d${k}`} onError={onError} onNotice={onNotice}/>
    <Card style={{ gap: 6 }}>
      <Kicker>HOW TO USE THEM WELL</Kicker>
      <Text style={{ color: C.text, lineHeight: 21 }}>{"🌙 Sleep: start it in bed, screen off, phone face down and on Do Not Disturb. Low volume, same time every night."}</Text>
      <Text style={{ color: C.text, lineHeight: 21 }}>{"☀️ Positive: mornings while you get ready, cook or walk. Music you like lifts mood quickly."}</Text>
      <Text style={{ color: C.text, lineHeight: 21 }}>{"⚡ Energy: gym, runs and chores. Faster songs (120–160 BPM) make hard work feel easier."}</Text>
      <Text style={{ color: C.text, lineHeight: 21 }}>{"🪷 සිංහල affirmations: listen and repeat aloud. The night ones are for bed, the morning ones to start the day."}</Text>
    </Card>
    <Empty>New picks every day at midnight.</Empty>
  </Screen>;
}

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Text, TouchableOpacity, View } from "react-native";
import { Btn, C, Card, chip, Kicker, Muted, Row as Line } from "../ui";
import {
  canDownload, canPlay, clock, deleteDownload, downloads, episodeId, hhmm, NOISES, pauseSound, playDownload, playNoise, seekSound,
  setSoundTimer, soundStatus, startDownload, stopSound, type Download, type DownloadJob, type Noise, type SoundStatus,
} from "../sound";

const TIMERS = [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 h"], [90, "1.5 h"], [0, "∞"]] as const;
const VOLUMES = [[0.3, "🔈 Low"], [0.6, "🔉 Mid"], [0.9, "🔊 High"]] as const;
const mb = (b: number) => `${Math.max(1, Math.round(b / 1048576))} MB`;

/** Polls the native player while a screen shows it (it keeps playing with the app closed). */
function useSound(everyMs = 2000): [SoundStatus | null, () => void] {
  const [s, setS] = useState<SoundStatus | null>(() => soundStatus());
  const refresh = useCallback(() => setS(soundStatus()), []);
  useEffect(() => { const t = setInterval(refresh, everyMs); return () => clearInterval(t); }, [refresh, everyMs]);
  return [s, refresh];
}

function NowPlaying({ s, refresh, onError }: { s: SoundStatus; refresh: () => void; onError: (m: string) => void }) {
  const act = (r: string) => { if (r) onError(r); setTimeout(refresh, 300); };
  const file = s.kind === "file";
  return <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.panel2, gap: 8 }}>
    <Text style={{ color: C.text, fontWeight: "900" }} numberOfLines={2}>{`${s.paused ? "⏸" : "🎧"} ${s.title}`}</Text>
    <Muted small>{[file && s.duration ? `${clock(s.position || 0)} / ${clock(s.duration)}` : null,
      s.ends_at ? `stops at ${hhmm(s.ends_at)} (fades out)` : "no timer"].filter(Boolean).join(" · ")}</Muted>
    <Line style={{ flexWrap: "wrap", gap: 8 }}>
      {file && <Btn kind="outline" title="⏪ 15s" onPress={() => act(seekSound(-15_000))}/>}
      <Btn kind="outline" title={s.paused ? "▶ Resume" : "⏸ Pause"} onPress={() => act(pauseSound())}/>
      {file && <Btn kind="outline" title="30s ⏩" onPress={() => act(seekSound(30_000))}/>}
      <Btn kind="danger" title="■ Stop" onPress={() => act(stopSound())}/>
    </Line>
    <Line style={{ flexWrap: "wrap", gap: 6 }}>
      <Muted small>Timer:</Muted>
      {TIMERS.map(([m, label]) => <TouchableOpacity key={label} onPress={() => act(setSoundTimer(m))} style={chip(false)}>
        <Text style={{ color: C.text2, fontWeight: "700", fontSize: 12 }}>{label}</Text></TouchableOpacity>)}
    </Line>
  </View>;
}

/**
 * Focus & sleep sounds made on the phone: no internet, no ads, keeps playing with the screen off. The sleep timer fades
 * out over the last minute. Brown or pink noise for sleep; any of them for focus blocks.
 */
export function NoiseCard({ onError, compact }: { onError: (m: string) => void; compact?: boolean }) {
  const [s, refresh] = useSound();
  const [kind, setKind] = useState<Noise>(() => (new Date().getHours() >= 20 || new Date().getHours() < 5 ? "brown" : "pink"));
  const [mins, setMins] = useState<number>(() => (new Date().getHours() >= 20 || new Date().getHours() < 5 ? 45 : 0));
  const [vol, setVol] = useState<number>(0.6);
  if (!canPlay()) return compact ? null : <Card><Kicker>🎧 FOCUS & SLEEP SOUNDS</Kicker><Muted small>Needs the new Android app (APK). Update Sakuna to use it.</Muted></Card>;
  const go = () => { const r = playNoise(kind, mins, vol); if (r) onError(r); setTimeout(refresh, 400); };
  const about = NOISES.find(n => n.key === kind)?.about || "";
  return <Card style={{ gap: 8 }}>
    <Kicker>🎧 FOCUS & SLEEP SOUNDS · OFFLINE</Kicker>
    {s?.playing && <NowPlaying s={s} refresh={refresh} onError={onError}/>}
    <Line style={{ flexWrap: "wrap", gap: 6 }}>{NOISES.map(n => <TouchableOpacity key={n.key} onPress={() => setKind(n.key)} style={chip(kind === n.key)}>
      <Text style={{ color: kind === n.key ? C.green : C.text2, fontWeight: "800" }}>{n.label}</Text></TouchableOpacity>)}</Line>
    {!compact && <Muted small>{about}</Muted>}
    <Line style={{ flexWrap: "wrap", gap: 6 }}>{TIMERS.map(([m, label]) => <TouchableOpacity key={label} onPress={() => setMins(m)} style={chip(mins === m, C.blue)}>
      <Text style={{ color: mins === m ? C.blue : C.text2, fontWeight: "700", fontSize: 12 }}>{label}</Text></TouchableOpacity>)}</Line>
    {!compact && <Line style={{ flexWrap: "wrap", gap: 6 }}>{VOLUMES.map(([v, label]) => <TouchableOpacity key={label} onPress={() => setVol(v)} style={chip(vol === v, C.blue)}>
      <Text style={{ color: vol === v ? C.blue : C.text2, fontWeight: "700", fontSize: 12 }}>{label}</Text></TouchableOpacity>)}</Line>}
    <Btn title={s?.playing && s.kind === kind ? "↻ Restart with these settings" : "▶ Play"} onPress={go}/>
    {!compact && <Muted small>Made on your phone: works offline, no ads, keeps playing with the screen off. Keep the volume low for sleep.</Muted>}
  </Card>;
}

/** Downloads a podcast episode for offline listening. Returns "" when it started (or is already there), else a reason. */
export function downloadEpisode(e: { audio?: unknown; title?: unknown; show?: unknown }): string {
  if (!canDownload()) return "Offline podcasts need the new Android app (APK).";
  const url = String(e.audio || "");
  if (!url.startsWith("https://")) return "This episode can't be downloaded.";
  return startDownload(url, String(e.title || "Podcast"), String(e.show || ""));
}

/** "⬇ Offline" button state for an episode in a list: saved, downloading (with %), failed or not yet. */
export function offlineState(audio: unknown, list: { files: Download[]; active: DownloadJob[] }): "saved" | "failed" | number | null {
  const id = episodeId(String(audio || ""));
  if (list.files.some(f => f.id === id)) return "saved";
  const job = list.active.find(j => j.id === id);
  return job ? (job.progress < 0 ? "failed" : job.progress) : null;
}

/** Episodes saved on this phone: play offline (picks up where you left off), skip, sleep timer, delete. */
export function DownloadsCard({ onError, onNotice, refreshKey = 0 }: { onError: (m: string) => void; onNotice: (m: string) => void; refreshKey?: number }) {
  const [list, setList] = useState(() => downloads());
  const [s, refresh] = useSound(1500);
  const [mins, setMins] = useState<number>(0);
  const busy = list.active.some(j => j.progress >= 0);
  useEffect(() => { setList(downloads()); }, [refreshKey]);
  useEffect(() => { if (!busy) return; const t = setInterval(() => setList(downloads()), 1500); return () => clearInterval(t); }, [busy]);
  if (!canDownload() || (!list.files.length && !list.active.length)) return null;
  const play = (d: Download) => { const r = playDownload(d.id, mins); if (r) onError(r); setTimeout(refresh, 500); };
  const remove = (id: string, title: string) => Alert.alert("Delete this download?", title, [{ text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => { if (s?.id === id) stopSound(); deleteDownload(id); setList(downloads()); onNotice("Download deleted"); } }]);
  return <Card style={{ gap: 8 }}>
    <Kicker>{`📥 ON THIS PHONE · ${list.files.length} episode${list.files.length === 1 ? "" : "s"} · ${list.free_mb.toLocaleString()} MB free`}</Kicker>
    {s?.playing && s.kind === "file" && <NowPlaying s={s} refresh={refresh} onError={onError}/>}
    {list.active.map(j => <Line key={j.id} style={{ gap: 8 }}>
      <Text style={{ color: j.progress < 0 ? C.red : C.text2, flex: 1 }} numberOfLines={2}>{j.progress < 0 ? `⚠️ ${j.error || "Download failed"}` : `⬇ Downloading… ${j.progress}%`}</Text>
      <TouchableOpacity onPress={() => { deleteDownload(j.id); setList(downloads()); }} hitSlop={8}><Text style={{ color: C.muted, fontWeight: "800" }}>✕</Text></TouchableOpacity>
    </Line>)}
    {[...list.files].sort((a, b) => b.at - a.at).map(d => <View key={d.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line, gap: 4 }}>
      <TouchableOpacity onPress={() => play(d)}><Text style={{ color: C.text, fontWeight: "800" }} numberOfLines={2}>{`▶ ${d.title}`}</Text></TouchableOpacity>
      <Line style={{ gap: 10 }}>
        <Muted small>{[d.show, mb(d.bytes), d.position > 5000 ? `stopped at ${clock(d.position)}` : null].filter(Boolean).join(" · ")}</Muted>
        <View style={{ flex: 1 }}/>
        <TouchableOpacity onPress={() => remove(d.id, d.title)} hitSlop={8}><Text style={{ color: C.muted }}>🗑</Text></TouchableOpacity>
      </Line>
    </View>)}
    {list.files.length > 0 && <Line style={{ flexWrap: "wrap", gap: 6 }}>
      <Muted small>Sleep timer:</Muted>
      {([[0, "Off"], [15, "15 min"], [30, "30 min"], [60, "1 h"]] as const).map(([m, label]) => <TouchableOpacity key={label} onPress={() => setMins(m)} style={chip(mins === m, C.blue)}>
        <Text style={{ color: mins === m ? C.blue : C.text2, fontWeight: "700", fontSize: 12 }}>{label}</Text></TouchableOpacity>)}
    </Line>}
    <Muted small>Saved in Sakuna's own storage on this phone; they play with no internet and remember where you stopped.</Muted>
  </Card>;
}

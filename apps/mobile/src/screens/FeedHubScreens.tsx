/**
 * 🧭 Feed Hub: one place for learning content. Tabs: For you · Videos · Psychology · Articles · News · සිංහල · Saved.
 * - For you: a daily pick, "Learn something today" (Wikipedia), the top items for you, Sinhala picks, this week's progress.
 * - Videos and News are the existing learning feed (with Swipe mode = reels) and news digest; Articles / Psychology use
 *   the same For-you ranking (what you like, finish, skip; your goals; freshness). Everything passes the learning filter.
 * - සිංහල: technology, motivation and psychology videos from the approved Sinhala channels, and BBC News සිංහල.
 * - Saved: what you saved and your Watch later list. Search and an All / සිංහල / English filter on every list.
 * Opening something counts toward your learning time and teaches the ranking; nothing is posted anywhere.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Image, Text, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { peek, type ApiRecord as Row } from "../api";
import { openInApp } from "../browser";
import { msg } from "../errors";
import { SectionNav, splitLabel } from "../SectionNav";
import { Btn, C, Card, Empty, Field, Kicker, Muted, Row as Line, Screen, chip } from "../ui";
import { canDownload, downloads } from "../sound";
import { DownloadsCard, downloadEpisode, offlineState } from "./SoundPlayerScreens";
import { Sheet } from "../sheet";
import { LearnFeedScreen } from "./LearnFeedScreen";
import { NewsScreen } from "./NewsScreen";

type Api = <T = Row>(path: string, method?: string, body?: unknown) => Promise<T>;
type Props = { api: Api; onError: (m: string) => void; onNotice: (m: string) => void };
type Lang = "all" | "si" | "en";

const SINHALA = /[඀-෿]/;
const CAT_ICON: Record<string, string> = { technology: "💻", educational: "📚", motivational: "🔥", psychology: "🧠" };
const TABS = ["foryou", "videos", "psych", "articles", "news", "si", "pods", "saved"] as const;
type Tab = typeof TABS[number];
const TAB_LABEL: Record<Tab, string> = { foryou: "✨ For you", videos: "🎬 Videos", psych: "🧠 Psychology", articles: "📰 Articles", news: "🗞 News",
  si: "🇱🇰 සිංහල", pods: "🎧 Podcasts", saved: "🔖 Saved" };
const LANG_KEY = "sakuna.feedLang";

/** The hub: tab bar on top, the chosen tab below. */
export function FeedHubScreen({ api, onError, onNotice, onOpenReels, initial = "foryou" }: Props & { onOpenReels: () => void; initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  return <View style={{ flex: 1 }}>
    <SectionNav items={TABS.map(t => splitLabel(t, TAB_LABEL[t]))} value={tab} onChange={k => setTab(k as Tab)}/>
    <View style={{ flex: 1 }}>
      {tab === "foryou" && <ForYou api={api} onError={onError} onNotice={onNotice} goTab={setTab}/>}
      {tab === "videos" && <LearnFeedScreen api={api} onError={onError} onNotice={onNotice} onOpenReels={onOpenReels}/>}
      {tab === "psych" && <HubList key="psych" api={api} onError={onError} onNotice={onNotice} path="/hub?only=psychology" title="🧠 PSYCHOLOGY · ARTICLES + VIDEOS"/>}
      {tab === "articles" && <HubList key="articles" api={api} onError={onError} onNotice={onNotice} path="/hub?kind=post" title="📰 ARTICLES FOR YOU"/>}
      {tab === "news" && <NewsScreen api={api} onError={onError} onNotice={onNotice}/>}
      {tab === "si" && <SinhalaTab api={api} onError={onError} onNotice={onNotice}/>}
      {tab === "pods" && <PodcastsTab api={api} onError={onError} onNotice={onNotice}/>}
      {tab === "saved" && <SavedTab api={api} onError={onError} onNotice={onNotice}/>}
    </View>
  </View>;
}

// ------------------------------------------------------------------------------------------------ shared pieces

function useLang(): [Lang, (l: Lang) => void] {
  const [lang, setLang] = useState<Lang>("all");
  useEffect(() => { void SecureStore.getItemAsync(LANG_KEY).then(v => { if (v === "si" || v === "en") setLang(v); }).catch(() => undefined); }, []);
  return [lang, (l: Lang) => { setLang(l); void SecureStore.setItemAsync(LANG_KEY, l).catch(() => undefined); }];
}

const langOk = (lang: Lang, it: Row) => lang === "all" || (lang === "si") === SINHALA.test(`${it.title || ""} ${it.channel || ""}`);
const matches = (q: string, it: Row) => !q.trim() || `${it.title || ""} ${it.channel || ""} ${it.summary || ""}`.toLowerCase().includes(q.trim().toLowerCase());

/** Search box + All / සිංහල / English. */
function Filters({ q, setQ, lang, setLang }: { q: string; setQ: (s: string) => void; lang: Lang; setLang: (l: Lang) => void }) {
  return <View style={{ gap: 8 }}>
    <Field value={q} onChangeText={setQ} placeholder="Search the feed…"/>
    <Line>{(["all", "si", "en"] as const).map(l => <TouchableOpacity key={l} onPress={() => setLang(l)} style={chip(lang === l)}>
      <Text style={{ color: lang === l ? C.green : C.text2, fontWeight: "800" }}>{l === "all" ? "All" : l === "si" ? "සිංහල" : "English"}</Text></TouchableOpacity>)}</Line>
  </View>;
}

/** Open (in-app browser, counted as learning time), Save and Watch later. */
function useActions(api: Api, onNotice: (m: string) => void, onError: (m: string) => void) {
  const open = useCallback((it: Row) => {
    void api("/reels/events", "POST", { events: [{ video_id: String(it.id).slice(0, 40), channel_id: it.channel_id || null, category: it.category || null,
      title: String(it.title || "").slice(0, 200), action: "view", seconds: 0 }] }).catch(() => undefined);
    openInApp(String(it.url), String(it.title || "Feed"), { category: "study", note: `Feed: ${String(it.title || "").slice(0, 80)}` });
  }, [api]);
  const save = useCallback((it: Row, later = false) => void api<Row>("/feed/saved", "POST", { url: it.url, title: String(it.title || "").slice(0, 200),
    category: it.category && CAT_ICON[it.category] ? it.category : null, later, item_id: it.id ? String(it.id).slice(0, 40) : null, channel_id: it.channel_id || null })
    .then(r => onNotice(later ? "⏰ Added to Watch later" : r.created === false ? "🔖 Already saved" : "🔖 Saved")).catch(e => onError(msg(e))), [api, onNotice, onError]);
  return { open, save };
}

/** One video / article row: thumbnail, title, where it's from, why it's here; Save and Later. */
function FeedItem({ it, open, save, big = false }: { it: Row; open: (it: Row) => void; save: (it: Row, later?: boolean) => void; big?: boolean }) {
  const post = it.kind === "post";
  return <TouchableOpacity onPress={() => open(it)} activeOpacity={0.85}>
    <View style={{ gap: 6, paddingVertical: 8, borderTopWidth: big ? 0 : 1, borderTopColor: C.line }}>
      {!!it.thumb && <Image source={{ uri: String(it.thumb) }} style={{ width: "100%", aspectRatio: big ? 16 / 9 : 2.4, borderRadius: 14, backgroundColor: C.panel2 }} resizeMode="cover"/>}
      <Text style={{ color: C.text, fontWeight: "900", fontSize: big ? 17 : 15 }} numberOfLines={3}>{`${post ? "📰" : "▶"} ${it.title}`}</Text>
      <Muted small>{[it.category && CAT_ICON[it.category] ? CAT_ICON[it.category] : "", it.channel, it.published, it.reason || it.why].filter(Boolean).join(" · ")}</Muted>
      {!!it.summary && <Text style={{ color: C.text2, lineHeight: 20 }} numberOfLines={big ? 4 : 2}>{String(it.summary)}</Text>}
      <Line>
        <TouchableOpacity onPress={() => save(it)} hitSlop={6}><Text style={{ color: C.green, fontWeight: "800" }}>🔖 Save</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => save(it, true)} hitSlop={6}><Text style={{ color: C.blue, fontWeight: "800" }}>⏰ Later</Text></TouchableOpacity>
      </Line>
    </View>
  </TouchableOpacity>;
}

// ------------------------------------------------------------------------------------------------ For you

function ForYou({ api, onError, onNotice, goTab }: Props & { goTab: (t: Tab) => void }) {
  const [v, setV] = useState<Row | null>(() => peek("/feed/today"));
  const [q, setQ] = useState("");
  const [lang, setLang] = useLang();
  const { open, save } = useActions(api, onNotice, onError);
  const load = useCallback(() => { api<Row>("/feed/today").then(setV).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <Screen><Empty>Picking today's best for you…</Empty></Screen>;
  const p = v.progress || {};
  const top = ((v.top || []) as Row[]).filter(it => langOk(lang, it) && matches(q, it));
  const si = (v.sinhala || []) as Row[];
  return <Screen onRefresh={load}>
    <Card style={{ gap: 4 }}>
      <Kicker>📈 YOUR LEARNING THIS WEEK</Kicker>
      <Text style={{ color: C.text, fontSize: 20, fontWeight: "900" }}>{`${p.minutes_week || 0} min · ${p.finished_week || 0} finished · ${p.days_week || 0}/7 days`}</Text>
      {!!p.by_category && Object.keys(p.by_category).length > 0 && <Muted small>{Object.entries(p.by_category as Record<string, number>)
        .map(([k, m]) => `${CAT_ICON[k] || "•"} ${m} min`).join("  ·  ")}</Muted>}
    </Card>
    {!!v.pick && <Card accent style={{ gap: 4 }}><Kicker>⭐ DAILY PICK</Kicker><FeedItem it={v.pick} open={open} save={save} big/></Card>}
    {!!v.learn && <Card style={{ gap: 6 }}>
      <Kicker>💡 LEARN SOMETHING TODAY</Kicker>
      <Text style={{ color: C.text, fontWeight: "900", fontSize: 17 }}>{v.learn.title}</Text>
      {!!v.learn.summary && <Text style={{ color: C.text2, lineHeight: 21 }} numberOfLines={6}>{v.learn.summary}</Text>}
      {((v.learn.on_this_day || []) as Row[]).map((e, i) => <Muted key={i} small>{`📅 ${e.year}: ${e.text}`}</Muted>)}
      {!!v.learn.url && <Btn kind="outline" title="Read on Wikipedia" onPress={() => open({ id: `wiki:${v.learn.title}`.slice(0, 40), url: v.learn.url, title: v.learn.title, category: "educational" })}/>}
    </Card>}
    <Filters q={q} setQ={setQ} lang={lang} setLang={setLang}/>
    <Card style={{ gap: 2 }}>
      <Kicker>✨ TOP FOR YOU</Kicker>
      {top.length ? top.map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>) : <Muted small>Nothing matches. Clear the search or pick All.</Muted>}
    </Card>
    {si.length > 0 && lang !== "en" && <Card style={{ gap: 2 }}>
      <Line><Kicker>🇱🇰 සිංහලෙන්</Kicker><View style={{ flex: 1 }}/><TouchableOpacity onPress={() => goTab("si")}><Text style={{ color: C.green, fontWeight: "800" }}>More ›</Text></TouchableOpacity></Line>
      {si.filter(it => matches(q, it)).map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>)}
    </Card>}
    {((v.sinhala_news || []) as Row[]).length > 0 && lang !== "en" && <Card style={{ gap: 2 }}>
      <Kicker>🗞 BBC NEWS සිංහල</Kicker>
      {(v.sinhala_news as Row[]).map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>)}
    </Card>}
    {((v.errors || []) as string[]).map(e => <Muted key={e} small>{`ℹ ${e}`}</Muted>)}
    <Muted small>Everything here passed the learning filter (no gossip, pranks, drama or clickbait) and is ranked by what you like, finish and skip.</Muted>
  </Screen>;
}

// ------------------------------------------------------------------------------------------------ Articles / Psychology

function HubList({ api, onError, onNotice, path, title }: Props & { path: string; title: string }) {
  const [items, setItems] = useState<Row[] | null>(() => (peek(path)?.items as Row[]) || null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [lang, setLang] = useLang();
  const { open, save } = useActions(api, onNotice, onError);
  const load = useCallback((more = false) => {
    setBusy(true);
    const ex = more && items ? `&exclude=${encodeURIComponent(items.map(i => i.id).join(","))}` : "";
    api<Row>(`${path}${ex}`).then(r => setItems(cur => (more && cur ? [...cur, ...(r.items as Row[])] : (r.items as Row[])))).catch(e => onError(msg(e))).finally(() => setBusy(false));
  }, [api, path, items, onError]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [path]);
  const shown = useMemo(() => (items || []).filter(it => langOk(lang, it) && matches(q, it)), [items, lang, q]);
  if (!items) return <Screen><Empty>Loading…</Empty></Screen>;
  return <Screen onRefresh={() => load()}>
    <Filters q={q} setQ={setQ} lang={lang} setLang={setLang}/>
    <Card style={{ gap: 2 }}>
      <Kicker>{title}</Kicker>
      {shown.length ? shown.map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>) : <Muted small>Nothing matches yet.</Muted>}
      <Btn kind="outline" title="Load more" busy={busy} onPress={() => load(true)}/>
    </Card>
  </Screen>;
}

// ------------------------------------------------------------------------------------------------ සිංහල

function SinhalaTab({ api, onError, onNotice }: Props) {
  const [v, setV] = useState<Row | null>(() => peek("/feed/sinhala"));
  const [cat, setCat] = useState<string>("all");
  const [q, setQ] = useState("");
  const { open, save } = useActions(api, onNotice, onError);
  const load = useCallback(() => { api<Row>("/feed/sinhala").then(setV).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!v) return <Screen><Empty>සිංහල වීඩියෝ ගෙන එමින්…</Empty></Screen>;
  const vids = ((v.videos || []) as Row[]).filter(it => (cat === "all" || it.category === cat) && matches(q, it));
  return <Screen onRefresh={load}>
    <Field value={q} onChangeText={setQ} placeholder="සොයන්න… / Search…"/>
    <Line>{[["all", "සියල්ල"], ["technology", "💻 තාක්ෂණය"], ["motivational", "🔥 අභිප්‍රේරණය"], ["psychology", "🧠 මනෝවිද්‍යාව"]].map(([k, l]) =>
      <TouchableOpacity key={k} onPress={() => setCat(k)} style={chip(cat === k)}><Text style={{ color: cat === k ? C.green : C.text2, fontWeight: "800" }}>{l}</Text></TouchableOpacity>)}</Line>
    <Card style={{ gap: 2 }}>
      <Kicker>{`🇱🇰 සිංහලෙන් ඉගෙන ගන්න · ${vids.length}`}</Kicker>
      {vids.length ? vids.map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>) : <Muted small>මෙතන තවම වීඩියෝ නැහැ. (Nothing here yet.)</Muted>}
    </Card>
    {((v.news || []) as Row[]).length > 0 && <Card style={{ gap: 2 }}>
      <Kicker>🗞 BBC NEWS සිංහල</Kicker>
      {(v.news as Row[]).map(it => <FeedItem key={String(it.id)} it={it} open={open} save={save}/>)}
    </Card>}
    {((v.articles || []) as Row[]).length > 0 && <Card style={{ gap: 2 }}>
      <Kicker>{`📰 සිංහල පුවත් · ${((v.article_sources || []) as string[]).join(", ")}`}</Kicker>
      {((v.articles as Row[]).filter(a => matches(q, a))).slice(0, 15).map(a => <FeedItem key={String(a.url)} open={open} save={save}
        it={{ ...a, kind: "post", channel: a.source, published: a.published ? String(a.published).slice(0, 10) : null, summary: a.excerpt }}/>)}
    </Card>}
    <Card style={{ gap: 4 }}>
      <Kicker>📺 CHANNELS</Kicker>
      {((v.channels || []) as Row[]).map(c => <Text key={String(c.channel_id)} style={{ color: C.text2 }}>{`${CAT_ICON[c.category] || "🗞"} ${c.name}`}</Text>)}
      <Muted small>Checked against their YouTube feeds: active and in Sinhala. Videos still pass the learning filter (gossip, pranks, songs and drama are hidden).</Muted>
    </Card>
    {((v.errors || []) as string[]).map(e => <Muted key={e} small>{`ℹ ${e}`}</Muted>)}
  </Screen>;
}

// ------------------------------------------------------------------------------------------------ Saved / Watch later

function SavedTab({ api, onError, onNotice }: Props) {
  const [rows, setRows] = useState<Row[] | null>(() => peek("/feed/saved") as Row[] | null);
  const [q, setQ] = useState("");
  const [quiz, setQuiz] = useState<Row | null>(null);
  const [lang, setLang] = useLang();
  const { open, save } = useActions(api, onNotice, onError);
  const load = useCallback(() => { api<Row[]>("/feed/saved").then(setRows).catch(e => onError(msg(e))); }, [api, onError]);
  useEffect(() => { load(); }, [load]);
  if (!rows) return <Screen><Empty>Loading…</Empty></Screen>;
  const remove = (r: Row) => Alert.alert("Remove this?", String(r.title), [{ text: "Keep", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void api(`/feed/saved/${r.id}`, "DELETE").then(() => { onNotice("🗑 Removed"); load(); }).catch(e => onError(msg(e))) }]);
  const move = (r: Row) => { save({ ...r, id: null }, !r.later); setTimeout(load, 600); };
  const list = rows.filter(r => langOk(lang, r) && matches(q, r));
  const section = (title: string, items: Row[], empty: string) => <Card style={{ gap: 2 }}>
    <Kicker>{`${title} · ${items.length}`}</Kicker>
    {items.length ? items.map(r => <View key={String(r.id)} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line, gap: 4 }}>
      <TouchableOpacity onPress={() => open(r)}><Text style={{ color: C.text, fontWeight: "800" }} numberOfLines={2}>{`${r.platform === "YouTube" ? "▶" : "📰"} ${r.title}`}</Text></TouchableOpacity>
      <Line><Muted small>{`${r.category ? `${CAT_ICON[r.category]} ` : ""}${r.platform} · ${new Date(String(r.created_at)).toLocaleDateString([], { day: "numeric", month: "short" })}`}</Muted>
        <View style={{ flex: 1 }}/>
        <TouchableOpacity onPress={() => setQuiz(r)} hitSlop={6}><Text style={{ color: C.green, fontWeight: "800" }}>🧠 Quiz me</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => move(r)} hitSlop={6}><Text style={{ color: C.blue, fontWeight: "800" }}>{r.later ? "🔖 Keep" : "⏰ Later"}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => remove(r)} hitSlop={6}><Text style={{ fontSize: 16 }}>🗑</Text></TouchableOpacity></Line>
    </View>) : <Muted small>{empty}</Muted>}
  </Card>;
  return <Screen onRefresh={load}>
    <Filters q={q} setQ={setQ} lang={lang} setLang={setLang}/>
    {section("⏰ WATCH LATER", list.filter(r => r.later), "Tap ⏰ Later on anything in the feed.")}
    {section("🔖 SAVED", list.filter(r => !r.later), "Tap 🔖 Save on anything you want to keep.")}
    {quiz && <QuizSheet api={api} item={quiz} onClose={() => setQuiz(null)} onError={onError} onNotice={onNotice} onOpen={() => open(quiz)}/>}
  </Screen>;
}

/** "Quiz me": answer 3 questions from memory, then check the source; your answers become review cards (deck "feed"). */
function QuizSheet({ api, item, onClose, onError, onNotice, onOpen }: Props & { item: Row; onClose: () => void; onOpen: () => void }) {
  const [quiz, setQuiz] = useState<Row | null>(null);
  const [answers, setAnswers] = useState<string[]>(["", "", ""]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Row>(`/feed/saved/${item.id}/quiz`).then(setQuiz).catch(e => { onError(msg(e)); onClose(); }); }, [api, item.id, onClose, onError]);
  const questions = (quiz?.questions || []) as string[];
  async function save() {
    setBusy(true);
    try {
      const r = await api<Row>(`/feed/saved/${item.id}/cards`, "POST", { answers: questions.map((question, i) => ({ question, answer: answers[i] || "" })) });
      onNotice(r.created ? `🧠 ${r.created} card${r.created === 1 ? "" : "s"} added · first review tomorrow` : "These are already in your cards");
      onClose();
    } catch (e) { onError(msg(e)); } finally { setBusy(false); }
  }
  return <Sheet title="🧠 Quiz me" onClose={onClose} full>
    <Text style={{ color: C.text, fontWeight: "900" }} numberOfLines={3}>{String(item.title)}</Text>
    {!quiz ? <Muted>Writing questions…</Muted> : <View style={{ gap: 10 }}>
      <Muted small>{quiz.how}</Muted>
      {questions.map((q, i) => <View key={q} style={{ gap: 4 }}>
        <Text style={{ color: C.text, fontWeight: "800" }}>{`${i + 1}. ${q}`}</Text>
        <Field value={answers[i]} onChangeText={t => setAnswers(answers.map((x, j) => (j === i ? t : x)))} placeholder="From memory…" multiline/>
      </View>)}
      <Line><Btn kind="outline" title="Open to check" onPress={onOpen} style={{ flex: 1 }}/>
        <Btn title="Add as cards" busy={busy} disabled={!answers.some(a => a.trim())} onPress={() => void save()} style={{ flex: 1 }}/></Line>
      {quiz.already_cards > 0 && <Muted small>{`${quiz.already_cards} of these are already in your cards.`}</Muted>}
      <Muted small>{quiz.source === "ai" ? "Questions written by AI from the title only." : "Testing yourself beats re-reading for what you still remember a week later."}</Muted>
    </View>}
  </Sheet>;
}

// ------------------------------------------------------------------------------------------------ Podcasts

const POD_LANGS = [["all", "All"], ["si", "සිංහල"], ["en", "English"], ["de", "Deutsch"]] as const;
const POD_TOPIC: Record<string, string> = { news: "🗞", english: "🇬🇧", german: "🇩🇪", psychology: "🧠", technology: "💻" };

/** Latest episodes from a few checked shows; ▶ plays in the in-app browser (counted as learning time); ⬇ saves one for offline. */
function PodcastsTab({ api, onError, onNotice }: Props) {
  const [lang, setLang] = useState<(typeof POD_LANGS)[number][0]>("all");
  const [dl, setDl] = useState(() => downloads()); const [dlKey, setDlKey] = useState(0);
  const downloading = dl.active.some(j => j.progress >= 0);
  useEffect(() => { if (!downloading) return; const t = setInterval(() => { const d = downloads(); setDl(d); if (!d.active.some(j => j.progress >= 0)) setDlKey(k => k + 1); }, 1500);
    return () => clearInterval(t); }, [downloading]);
  const offline = (e: Row) => { const r = downloadEpisode(e); if (r) onError(r); else onNotice("⬇ Downloading for offline listening…"); setDl(downloads()); };
  const [v, setV] = useState<Row | null>(null);
  const { save } = useActions(api, onNotice, onError);
  const load = useCallback(() => { setV(null); api<Row>(`/feed/podcasts?lang=${lang}`).then(setV).catch(e => onError(msg(e))); }, [api, lang, onError]);
  useEffect(() => { load(); }, [load]);
  const play = (e: Row) => openInApp(String(e.audio), String(e.title), { category: "study", note: `Podcast: ${String(e.show)} · ${String(e.title).slice(0, 60)}` });
  return <Screen onRefresh={() => { load(); setDl(downloads()); setDlKey(k => k + 1); }}>
    <DownloadsCard onError={onError} onNotice={onNotice} refreshKey={dlKey}/>
    <Line>{POD_LANGS.map(([k, label]) => <TouchableOpacity key={k} onPress={() => setLang(k)} style={chip(lang === k)}>
      <Text style={{ color: lang === k ? C.green : C.text2, fontWeight: "800" }}>{label}</Text></TouchableOpacity>)}</Line>
    {!v ? <Empty>Loading episodes…</Empty> : <Card style={{ gap: 2 }}>
      <Kicker>{`🎧 LATEST · ${(v.shows as Row[]).map(s => s.name).join(", ")}`}</Kicker>
      {(v.episodes as Row[]).map(e => <View key={String(e.audio)} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line, gap: 4 }}>
        <TouchableOpacity onPress={() => play(e)}><Text style={{ color: C.text, fontWeight: "800" }} numberOfLines={2}>{`▶ ${e.title}`}</Text></TouchableOpacity>
        <Muted small>{[`${POD_TOPIC[e.topic] || "🎧"} ${e.show}`, e.minutes ? `${e.minutes} min` : null, e.published ? String(e.published).slice(0, 10) : null].filter(Boolean).join(" · ")}</Muted>
        {!!e.about && <Text style={{ color: C.text2, lineHeight: 19 }} numberOfLines={2}>{String(e.about)}</Text>}
        <Line>
          <TouchableOpacity onPress={() => play(e)} hitSlop={6}><Text style={{ color: C.green, fontWeight: "800" }}>▶ Play</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => save({ url: e.page || e.audio, title: `🎧 ${e.title}` })} hitSlop={6}><Text style={{ color: C.green, fontWeight: "800" }}>🔖 Save</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => save({ url: e.page || e.audio, title: `🎧 ${e.title}` }, true)} hitSlop={6}><Text style={{ color: C.blue, fontWeight: "800" }}>⏰ Later</Text></TouchableOpacity>
          {canDownload() && (() => { const st = offlineState(e.audio, dl);
            return st === "saved" ? <Text style={{ color: C.muted, fontWeight: "800" }}>📥 Offline ✓</Text>
              : typeof st === "number" ? <Text style={{ color: C.muted, fontWeight: "800" }}>{`⬇ ${st}%`}</Text>
              : <TouchableOpacity onPress={() => offline(e)} hitSlop={6}><Text style={{ color: C.green, fontWeight: "800" }}>{st === "failed" ? "↻ Retry download" : "⬇ Offline"}</Text></TouchableOpacity>; })()}
        </Line>
      </View>)}
      {!(v.episodes as Row[]).length && <Muted small>No episodes right now. Pull down to try again.</Muted>}
    </Card>}
    {!!v && (v.errors as string[]).map(x => <Muted key={x} small>{`⚠️ ${x}`}</Muted>)}
    {!!v && <Muted small>{v.how}</Muted>}
  </Screen>;
}

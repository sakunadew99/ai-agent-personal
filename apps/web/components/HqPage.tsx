"use client";

/** Sakuna HQ on the web: the same 3D office as the phone (scene page from the API, shown via srcDoc; data sent as messages). */
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL, apiRequest, postJson, type JsonRecord as Row } from "@/lib/api";

const WEB_PAGE: Record<string, string> = { Today: "Today", Plan: "Planner", Roadmap: "Home", Wealth: "$1M journey", Gym: "Gym", Learning: "Learning",
  Mindset: "Mindset studio", Sleep: "Sleep", Focus: "Focus", Team: "AI team", Approvals: "Approvals", Dashboard: "Home" };

export function HqPage({ token, onNavigate }: { token: string; onNavigate: (page: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [data, setData] = useState<Row | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => { fetch(`${API_URL}/api/v1/hq/scene`).then(r => r.ok ? r.text() : Promise.reject(new Error(`HQ page ${r.status}`))).then(setHtml).catch(e => setError(String(e.message || e))); }, []);
  const load = useCallback(() => { apiRequest<Row>("/hq", token).then(setData).catch(e => setError(String(e.message || e))); }, [token]);
  useEffect(() => { load(); const id = setInterval(load, 60000); return () => clearInterval(id); }, [load]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;          // only the HQ frame
      let m: Row; try { m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (m.type === "ready") setReady(true);
      if (m.type === "open") onNavigate(WEB_PAGE[String(m.target)] || "Home");
      if (m.type === "error") setError("3D isn't available in this browser right now.");
      if (m.type === "action") {                                       // tap-to-do from the scene
        if (m.action === "water") apiRequest("/water", token, postJson({ ml: Number(m.ml) || 250 })).then(load)
          .catch(() => frame.current?.contentWindow?.postMessage(JSON.stringify({ type: "water_done", ok: false }), "*"));
        if (m.action === "approvals") onNavigate("Approvals");
        if (m.action === "task" && m.id && window.confirm(`Mark "${m.title}" done?`)) apiRequest(`/tasks/${m.id}/complete`, token, { method: "PATCH" }).then(load).catch(e => setError(String(e.message || e)));
      }
    };
    window.addEventListener("message", on); return () => window.removeEventListener("message", on);
  }, [onNavigate, token, load]);
  const replay = () => apiRequest<Row>("/hq/replay", token).then(r => frame.current?.contentWindow?.postMessage(JSON.stringify({ type: "replay", title: "YOUR WEEK", steps: r.steps }), "*")).catch(e => setError(String(e.message || e)));
  useEffect(() => { if (ready && data) frame.current?.contentWindow?.postMessage(JSON.stringify({ type: "data", data: { ...data, workers: [] } }), "*"); }, [ready, data]);

  const kpis = (data?.kpis as Row[]) || [];
  const lvl = data?.money?.level as Row | undefined;
  return <div style={{ display: "flex", flexDirection: "column", gap: 10, height: "calc(100vh - 140px)", minHeight: 480 }}>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <b style={{ marginRight: 8 }}>🏢 {lvl ? `${lvl.name} · level ${lvl.level}` : "Sakuna HQ"}</b>
      <button className="d-chip" disabled={!ready} onClick={() => void replay()}>🎬 Replay my week</button>
      {kpis.map(k => <span key={k.key} style={{ padding: "5px 10px", borderRadius: 12, fontSize: 13, fontWeight: 700, background: k.good ? "rgba(57,217,138,.15)" : "rgba(255,183,77,.18)" }}>{k.icon} {k.label}: {k.value}</span>)}
    </div>
    {error ? <div className="empty-state">{error}</div>
      : html ? <iframe ref={frame} title="Sakuna HQ" srcDoc={html} sandbox="allow-scripts" style={{ flex: 1, width: "100%", border: 0, borderRadius: 16, background: "#0b1020" }}/>
      : <div className="loading"><span className="spinner"/>Building your office…</div>}
    <small className="muted">Drag to turn, pinch or scroll to zoom, tap a room to open it. Tap the water cooler for +250 ml, a whiteboard task to finish it, the envelopes for approvals. Decorations, themes and your robot are set in the phone app (🛒).</small>
  </div>;
}

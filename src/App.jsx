import { useEffect, useState, useRef, useCallback } from "react";
import { io } from "socket.io-client";
import {
  LineChart, Line, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer
} from "recharts";
import AIChatBox from "./Aichatbox";
import HistoryDashboard from "./ViewHistory";

// ─── Constants ────────────────────────────────────────────────────────────────
const API_BASE    = "http://127.0.0.1:5001";
const MAX_PPM     = 1000;
const MAX_HISTORY = 30;
const OFFLINE_MS  = 10_000;

// ─── Classification helpers (shared across components) ────────────────────────
export function classifyGas(ppm) {
  if (ppm > 700) return { label: "DANGER",   hex: "#ef4444", ring: "rgba(239,68,68,0.15)",  badge: "#7f1d1d" };
  if (ppm > 500) return { label: "WARNING",  hex: "#f97316", ring: "rgba(249,115,22,0.12)", badge: "#7c2d12" };
  if (ppm > 300) return { label: "ELEVATED", hex: "#eab308", ring: "rgba(234,179,8,0.12)",  badge: "#713f12" };
  return               { label: "SAFE",      hex: "#22c55e", ring: "rgba(34,197,94,0.10)",  badge: "#14532d" };
}

export function classifyTemp(t) {
  if (t > 45) return { label: "CRITICAL", hex: "#ef4444" };
  if (t > 35) return { label: "HIGH",     hex: "#f97316" };
  if (t > 30) return { label: "WARM",     hex: "#eab308" };
  if (t < 10) return { label: "COLD",     hex: "#38bdf8" };
  return             { label: "NORMAL",   hex: "#22c55e" };
}

export function classifyHum(h) {
  if (h > 85) return { label: "HIGH",   hex: "#ef4444" };
  if (h > 70) return { label: "HUMID",  hex: "#f97316" };
  if (h < 20) return { label: "DRY",    hex: "#ef4444" };
  if (h < 30) return { label: "LOW",    hex: "#eab308" };
  return             { label: "NORMAL", hex: "#22c55e" };
}

export function overallRisk({ temperature, humidity, gasPPM, smoke }) {
  if (smoke === 0)                                              return { level: "CRITICAL", hex: "#ef4444", emoji: "🚨" };
  if (gasPPM > 700)                                             return { level: "DANGER",   hex: "#ef4444", emoji: "🔴" };
  if (gasPPM > 500 || temperature > 40)                        return { level: "HIGH",     hex: "#f97316", emoji: "🟠" };
  if (gasPPM > 300 || temperature > 35 || humidity > 80)       return { level: "MODERATE", hex: "#eab308", emoji: "🟡" };
  return                                                        { level: "LOW",      hex: "#22c55e", emoji: "🟢" };
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span style={{ fontFamily: "'DM Mono', monospace", fontSize: 13, color: "rgba(255,255,255,0.45)", letterSpacing: 1 }}>
      {now.toLocaleString("th-TH", {
        year: "numeric", month: "short", day: "numeric",
        hour: "2-digit", minute: "2-digit", second: "2-digit"
      })}
    </span>
  );
}

function OnlineBadge({ isOnline }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5,
      fontSize: 10, fontWeight: 700, letterSpacing: 1.5,
      padding: "3px 9px", borderRadius: 20,
      background: isOnline ? "rgba(34,197,94,0.12)" : "rgba(100,100,100,0.15)",
      color: isOnline ? "#22c55e" : "#6b7280",
      border: `1px solid ${isOnline ? "rgba(34,197,94,0.3)" : "rgba(100,100,100,0.2)"}`,
    }}>
      <span style={{
        width: 6, height: 6, borderRadius: "50%",
        background: isOnline ? "#22c55e" : "#6b7280",
        boxShadow: isOnline ? "0 0 6px #22c55e" : "none",
        animation: isOnline ? "onlinePulse 2s infinite" : "none"
      }} />
      {isOnline ? "ONLINE" : "OFFLINE"}
    </span>
  );
}

function SummaryCard({ icon, label, value, unit, status, hex }) {
  return (
    <div style={{
      background: "rgba(255,255,255,0.04)",
      border: `1px solid ${hex}30`,
      borderRadius: 16,
      padding: "18px 20px",
      display: "flex", flexDirection: "column", gap: 6,
      position: "relative", overflow: "hidden",
      transition: "transform 0.2s, box-shadow 0.2s",
    }}
      onMouseEnter={e => { e.currentTarget.style.transform = "translateY(-2px)"; e.currentTarget.style.boxShadow = `0 8px 24px ${hex}20`; }}
      onMouseLeave={e => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = ""; }}
    >
      <div style={{ position: "absolute", top: 0, right: 0, width: 80, height: 80, background: `radial-gradient(circle, ${hex}15, transparent 70%)`, borderRadius: "0 16px 0 80px", pointerEvents: "none" }} />
      <div style={{ fontSize: 20 }}>{icon}</div>
      <div style={{ fontSize: 11, letterSpacing: 2, opacity: 0.4, fontWeight: 600 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 4 }}>
        <span style={{ fontSize: 28, fontWeight: 700, color: hex, fontFamily: "'DM Mono', monospace" }}>{value}</span>
        <span style={{ fontSize: 13, opacity: 0.5 }}>{unit}</span>
      </div>
      <div style={{
        alignSelf: "flex-start", fontSize: 10, fontWeight: 700, letterSpacing: 1.2,
        padding: "2px 8px", borderRadius: 8,
        background: `${hex}18`, color: hex, border: `1px solid ${hex}30`
      }}>{status}</div>
    </div>
  );
}

function GaugeArc({ value, max, label, unit, hex }) {
  const pct    = Math.min(Math.max(value / max, 0), 1);
  const r      = 52;
  const cx     = 70;
  const cy     = 70;
  const startAngle = -220;
  const sweep  = 260;
  const toRad  = deg => (deg * Math.PI) / 180;
  const arcPt  = (deg) => {
    const a = toRad(deg);
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  };
  const endDeg = startAngle + sweep * pct;
  const large  = sweep * pct > 180 ? 1 : 0;

  const trackD = `M ${arcPt(startAngle)} A ${r} ${r} 0 1 1 ${arcPt(startAngle + sweep - 0.01)}`;
  const fillD  = pct > 0.001
    ? `M ${arcPt(startAngle)} A ${r} ${r} 0 ${large} 1 ${arcPt(endDeg)}`
    : null;

  return (
    <div style={{ textAlign: "center" }}>
      <svg width={140} height={140} viewBox="0 0 140 140">
        <path d={trackD} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth={10} strokeLinecap="round" />
        {fillD && <path d={fillD} fill="none" stroke={hex} strokeWidth={10} strokeLinecap="round" style={{ filter: `drop-shadow(0 0 4px ${hex}80)` }} />}
        <text x={cx} y={cy - 4} textAnchor="middle" fill="white" fontSize={18} fontWeight={700} fontFamily="'DM Mono', monospace">{typeof value === "number" ? value.toFixed(1) : "—"}</text>
        <text x={cx} y={cy + 16} textAnchor="middle" fill={hex} fontSize={11}>{unit}</text>
      </svg>
      <div style={{ fontSize: 11, letterSpacing: 1.5, opacity: 0.5, marginTop: -8 }}>{label}</div>
    </div>
  );
}

function AlertItem({ alert }) {
  const colorMap = { "🔥 FIRE": "#ef4444", "⚠️ GAS HIGH": "#f97316", "🌡️ TEMP HIGH": "#eab308" };
  const hex = colorMap[alert.type] || "#ef4444";
  return (
    <div style={{
      padding: "10px 14px", marginBottom: 8, borderRadius: 12,
      background: `${hex}0d`, border: `1px solid ${hex}25`,
      fontSize: 12, lineHeight: 1.7
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontWeight: 700, color: hex }}>{alert.type}</span>
        <span style={{ fontSize: 10, opacity: 0.4 }}>{alert.time}</span>
      </div>
      <div style={{ opacity: 0.65, marginTop: 2 }}>
        Gas: <b>{alert.gas} PPM</b> · Temp: <b>{alert.temp}°C</b> · Hum: <b>{alert.hum}%</b>
      </div>
    </div>
  );
}

function AIInsightPanel({ aiReport, aiLoading, aiLastTime }) {
  if (!aiReport) {
    return (
      <div style={{ textAlign: "center", padding: "32px 0", opacity: 0.35, fontSize: 13 }}>
        <div style={{ fontSize: 28, marginBottom: 8 }}>🤖</div>
        รอรับข้อมูลเซ็นเซอร์...
      </div>
    );
  }

  const { overall, sensors, trends, aiInsight } = aiReport;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
      {/* Left: sensor rows */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={sectionLabel}>SENSOR STATUS</div>
        {sensors.map((s, i) => (
          <div key={i} style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "10px 14px", borderRadius: 12,
            background: s.bg, border: `1px solid ${s.color}25`
          }}>
            <div>
              <div style={{ fontSize: 11, opacity: 0.45, marginBottom: 2 }}>{s.name}</div>
              <div style={{ fontSize: 17, fontWeight: 700, color: s.color, fontFamily: "'DM Mono', monospace" }}>{s.value}</div>
              <div style={{ fontSize: 10, opacity: 0.35, marginTop: 2 }}>{s.ref}</div>
            </div>
            <div style={{
              padding: "3px 9px", borderRadius: 8,
              background: `${s.color}18`, color: s.color,
              fontSize: 10, fontWeight: 700, letterSpacing: 1
            }}>{s.icon} {s.label}</div>
          </div>
        ))}
      </div>

      {/* Right: overall + trend + AI insight */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Overall risk badge */}
        <div style={{
          padding: "16px", borderRadius: 14, textAlign: "center",
          background: `${overall.color}12`, border: `1px solid ${overall.color}35`
        }}>
          <div style={{ fontSize: 24, marginBottom: 4 }}>{overall.icon}</div>
          <div style={{ fontWeight: 800, fontSize: 15, color: overall.color, letterSpacing: 1 }}>{overall.label}</div>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 3 }}>{overall.th}</div>
        </div>

        {/* Trends */}
        {trends.length > 0 && (
          <div style={{ padding: "12px 14px", borderRadius: 12, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <div style={sectionLabel}>TREND (5 รอบล่าสุด)</div>
            {trends.map((tr, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                <span style={{ fontSize: 12, opacity: 0.55 }}>{tr.arrow} {tr.key}</span>
                <span style={{ fontSize: 12, fontWeight: 700, color: tr.color, fontFamily: "'DM Mono', monospace" }}>{tr.val}</span>
              </div>
            ))}
          </div>
        )}

        {/* AI Insight */}
        {aiInsight ? (
          <div style={{ padding: "14px 16px", borderRadius: 12, background: "rgba(34,197,94,0.05)", border: "1px solid rgba(34,197,94,0.15)", flex: 1 }}>
            <div style={{ ...sectionLabel, color: "#22c55e" }}>AI INSIGHT</div>
            {[
              { icon: "📍", key: "สถานการณ์", val: aiInsight.situation },
              { icon: "🔍", key: "สาเหตุ",     val: aiInsight.cause },
              { icon: "⚡", key: "แนะนำ",      val: aiInsight.action },
              { icon: "📈", key: "คาดการณ์",   val: aiInsight.forecast },
            ].map((item, i) => (
              <div key={i} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 10, opacity: 0.4, letterSpacing: 1, marginBottom: 2 }}>{item.icon} {item.key.toUpperCase()}</div>
                <div style={{ fontSize: 13, lineHeight: 1.65, color: "rgba(255,255,255,0.88)" }}>{item.val}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 12, background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)" }}>
            <div style={{ textAlign: "center", opacity: 0.35, fontSize: 12 }}>
              <div style={{ fontSize: 20, marginBottom: 6 }}>🧠</div>
              {aiLoading ? "AI กำลังวิเคราะห์เชิงลึก..." : "รอการวิเคราะห์ AI ครั้งแรก..."}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Mini line chart for history panel
function MiniChart({ data, dataKey, hex }) {
  if (!data || data.length < 2) return <div style={{ textAlign: "center", opacity: 0.3, paddingTop: 30, fontSize: 12 }}>ไม่มีข้อมูล</div>;
  return (
    <ResponsiveContainer width="100%" height={80}>
      <AreaChart data={data} margin={{ top: 4, right: 4, left: -30, bottom: 0 }}>
        <defs>
          <linearGradient id={`grad_${dataKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={hex} stopOpacity={0.3} />
            <stop offset="100%" stopColor={hex} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
        <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 9 }} />
        <Tooltip
          contentStyle={{ background: "#0f172a", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 11 }}
          labelStyle={{ color: "rgba(255,255,255,0.4)" }}
          itemStyle={{ color: hex }}
        />
        <Area type="monotone" dataKey={dataKey} stroke={hex} strokeWidth={1.5} fill={`url(#grad_${dataKey})`} dot={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ─── Styles helpers ────────────────────────────────────────────────────────────
const card = {
  background: "rgba(255,255,255,0.04)",
  backdropFilter: "blur(16px)",
  borderRadius: 18,
  border: "1px solid rgba(255,255,255,0.08)",
  padding: "22px 24px",
};

const sectionLabel = {
  fontSize: 10, letterSpacing: 2, opacity: 0.35, fontWeight: 600,
  marginBottom: 10, textTransform: "uppercase"
};

// ─── Main App ─────────────────────────────────────────────────────────────────
export default function App() {
  const socketRef    = useRef(null);
  const lastAlertRef = useRef(0);
  const aiThrottle   = useRef(0);
  const lastSeenRef  = useRef(null);

  const [page,   setPage]   = useState("dashboard");
  const [isOnline, setIsOnline] = useState(false);

  const [data, setData] = useState({
    temperature: 0, humidity: 0, gasPPM: 0, smoke: 1
  });

  const [history,      setHistory]      = useState([]);
  const [thermalImage, setThermalImage] = useState("");
  const [alerts,       setAlerts]       = useState([]);
  const [aiReport,     setAiReport]     = useState(null);
  const [aiLoading,    setAiLoading]    = useState(false);
  const [aiLastTime,   setAiLastTime]   = useState(null);

  // Offline watchdog
  useEffect(() => {
    const id = setInterval(() => {
      if (lastSeenRef.current && Date.now() - lastSeenRef.current > OFFLINE_MS) {
        setIsOnline(false);
      }
    }, 2000);
    return () => clearInterval(id);
  }, []);

  // Socket.IO
  useEffect(() => {
    const socket = io(API_BASE, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: 10,
      reconnectionDelay: 2000,
    });
    socketRef.current = socket;

    socket.on("connect",       () => setIsOnline(true));
    socket.on("disconnect",    () => setIsOnline(false));
    socket.on("connect_error", () => setIsOnline(false));

    socket.on("sensor_update", (payload) => {
      if (!payload) return;
      lastSeenRef.current = Date.now();
      setIsOnline(true);

      const gas   = payload.gas         ?? 0;
      const temp  = payload.temperature ?? 0;
      const hum   = payload.humidity    ?? 0;
      const smoke = payload.smoke       ?? 1;
      const now   = new Date();

      setData({ temperature: temp, humidity: hum, gasPPM: gas, smoke });

      setHistory(prev => {
        const next = [...prev, { ...payload, gasPPM: gas, time: now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) }];
        return next.slice(-MAX_HISTORY);
      });

      // Alert throttle
      if ((gas > 500 || temp > 35 || smoke === 0) && Date.now() - lastAlertRef.current > 10_000) {
        lastAlertRef.current = Date.now();
        setAlerts(prev => [{
          time: now.toLocaleString("th-TH"),
          gas, temp, hum,
          type: smoke === 0 ? "🔥 FIRE" : gas > 500 ? "⚠️ GAS HIGH" : "🌡️ TEMP HIGH"
        }, ...prev].slice(0, 20));
      }
    });

    socket.on("thermal_frame", (payload) => {
      if (!payload) return;
      const b64 = typeof payload === "string" ? payload : (payload.image ?? payload.value1 ?? "");
      if (b64) setThermalImage(b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`);
    });

    return () => socket.disconnect();
  }, []);

  // Local analysis builder
  const buildLocalReport = useCallback((d, hist) => {
    const { temperature: t, humidity: h, gasPPM: g, smoke: s } = d;
    const mk = (color, label, bg, icon) => ({ color, label, bg, icon });

    const gasC  = g > 700 ? mk("#ef4444","DANGER",  "rgba(239,68,68,0.10)","🔴")
                : g > 500 ? mk("#f97316","WARNING", "rgba(249,115,22,0.10)","🟠")
                : g > 300 ? mk("#eab308","ELEVATED","rgba(234,179,8,0.10)","🟡")
                :            mk("#22c55e","SAFE",    "rgba(34,197,94,0.08)","🟢");
    const tmpC  = t > 40   ? mk("#ef4444","CRITICAL","rgba(239,68,68,0.10)","🔴")
                : t > 35   ? mk("#f97316","HIGH",    "rgba(249,115,22,0.10)","🟠")
                : t > 30   ? mk("#eab308","WARM",    "rgba(234,179,8,0.10)","🟡")
                :              mk("#22c55e","NORMAL",  "rgba(34,197,94,0.08)","🟢");
    const humC  = h > 80   ? mk("#ef4444","HIGH",    "rgba(239,68,68,0.10)","🔴")
                : h > 70   ? mk("#f97316","HUMID",   "rgba(249,115,22,0.10)","🟠")
                : h < 25   ? mk("#ef4444","DRY",     "rgba(239,68,68,0.10)","🔴")
                : h < 30   ? mk("#eab308","LOW",     "rgba(234,179,8,0.10)","🟡")
                :              mk("#22c55e","NORMAL",  "rgba(34,197,94,0.08)","🟢");
    const smokeC = s === 0 ? mk("#ef4444","ALARM",  "rgba(239,68,68,0.12)","🚨")
                :             mk("#22c55e","SAFE",   "rgba(34,197,94,0.08)","✅");

    const overall = s === 0 || g > 700 ? { label:"CRITICAL", color:"#ef4444", icon:"🚨", th:"วิกฤต — ต้องดำเนินการทันที" }
                  : g > 500 || t > 40  ? { label:"HIGH",     color:"#f97316", icon:"🔴", th:"ความเสี่ยงสูง — ต้องตรวจสอบ" }
                  : g > 300 || t > 35 || h > 80 ? { label:"MODERATE", color:"#eab308", icon:"🟡", th:"ปานกลาง — ควรติดตาม" }
                  :                                { label:"LOW",      color:"#22c55e", icon:"🟢", th:"ต่ำ — ระบบปกติ" };

    let trends = [];
    if (hist.length >= 3) {
      const r  = hist.slice(-5);
      const dG = (r[r.length - 1].gasPPM || 0) - (r[0].gasPPM || 0);
      const dT = (r[r.length - 1].temperature || 0) - (r[0].temperature || 0);
      const dH = (r[r.length - 1].humidity || 0) - (r[0].humidity || 0);
      trends = [
        { key: "ก๊าซ MQ-2", arrow: dG > 8 ? "📈" : dG < -8 ? "📉" : "➡️", val: `${dG > 0 ? "+" : ""}${dG.toFixed(0)} PPM`, color: dG > 8 ? "#f97316" : dG < -8 ? "#22c55e" : "#6b7280" },
        { key: "อุณหภูมิ",   arrow: dT > 1 ? "📈" : dT < -1 ? "📉" : "➡️", val: `${dT > 0 ? "+" : ""}${dT.toFixed(1)}°C`,  color: dT > 1 ? "#f97316" : dT < -1 ? "#22c55e" : "#6b7280" },
        { key: "ความชื้น",   arrow: dH > 5 ? "📈" : dH < -5 ? "📉" : "➡️", val: `${dH > 0 ? "+" : ""}${dH.toFixed(0)}%`,   color: dH > 5 ? "#f97316" : dH < -5 ? "#22c55e" : "#6b7280" },
      ];
    }

    return {
      overall,
      sensors: [
        { name: "MQ-2 ก๊าซ/ควัน",   value: `${g.toFixed(1)} PPM`, ref: "ปกติ <300 PPM",   ...gasC  },
        { name: "DHT22 อุณหภูมิ",    value: `${t.toFixed(1)} °C`,  ref: "เหมาะสม 18–30°C", ...tmpC  },
        { name: "DHT22 ความชื้น",    value: `${h.toFixed(1)} %RH`, ref: "เหมาะสม 30–70%",  ...humC  },
        { name: "Smoke Detector",    value: s === 0 ? "ALARM" : "SAFE", ref: "0=ควัน 1=ปกติ", ...smokeC },
      ],
      trends,
      aiInsight: null,
    };
  }, []);

  // AI enrichment (throttled 60s)
  useEffect(() => {
    if (data.gasPPM === 0 && data.temperature === 0) return;

    setAiReport(prev => ({ ...buildLocalReport(data, history), aiInsight: prev?.aiInsight ?? null }));

    const now = Date.now();
    if (now - aiThrottle.current < 60_000) return;
    aiThrottle.current = now;

    (async () => {
      const { temperature: t, humidity: h, gasPPM: g, smoke: s } = data;
      const timeStr = new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
      setAiLoading(true);
      try {
        const res = await fetch(`${API_BASE}/ai`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system: "คุณคือ AI วิศวกรระบบ Safety Monitoring ผู้เชี่ยวชาญ ตอบภาษาไทย กระชับมาก ใช้ตัวเลขจริง",
            messages: [{ role: "user", content:
              `วิเคราะห์เซ็นเซอร์ ณ เวลา ${timeStr}:\n- ก๊าซ MQ-2: ${g.toFixed(1)} PPM\n- อุณหภูมิ: ${t.toFixed(1)}°C\n- ความชื้น: ${h.toFixed(1)}%RH\n- Smoke: ${s === 0 ? "ตรวจพบควัน!" : "ปกติ"}\n\nตอบ JSON เท่านั้น ไม่มี markdown:\n{"situation":"...","cause":"...","action":"...","forecast":"..."}`
            }],
            max_tokens: 300
          })
        });
        const json  = await res.json();
        const raw   = (json.content?.map(c => c.text || "").join("") || "").trim();
        const clean = raw.replace(/```json|```/g, "").trim();
        const ins   = JSON.parse(clean);
        setAiReport(prev => prev ? { ...prev, aiInsight: ins } : null);
        setAiLastTime(new Date().toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }));
      } catch { /* silently keep local report */ }
      setAiLoading(false);
    })();
  }, [data, history, buildLocalReport]);

  // ─── Derived values ──────────────────────────────────────────────────────────
  const gasDisplay = Math.max(0, Math.min(MAX_PPM, Number(data.gasPPM ?? 0)));
  const gasC       = classifyGas(gasDisplay);
  const tempC      = classifyTemp(data.temperature);
  const humC       = classifyHum(data.humidity);
  const risk       = overallRisk(data);
  const isDanger   = data.smoke === 0;

  // ─── Render ──────────────────────────────────────────────────────────────────
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: 'Plus Jakarta Sans', sans-serif; background: #04090f; color: #fff; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 4px; }
        @keyframes onlinePulse { 0%,100%{opacity:1;transform:scale(1)} 50%{opacity:0.4;transform:scale(1.3)} }
        @keyframes firePulse   { 0%,100%{transform:scale(1)} 50%{transform:scale(1.15)} }
        @keyframes critFlash   { 0%,100%{box-shadow:0 0 12px rgba(239,68,68,0.2)} 50%{box-shadow:0 0 40px rgba(239,68,68,0.7)} }
      `}</style>

      <div style={{ minHeight: "100vh", background: "radial-gradient(ellipse 80% 50% at 50% -10%, #0c1929, #04090f 60%)" }}>

        {/* ── Header ── */}
        <header style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "16px 32px",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          background: "rgba(4,9,15,0.8)", backdropFilter: "blur(20px)",
          position: "sticky", top: 0, zIndex: 50
        }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{
              width: 36, height: 36, borderRadius: 10,
              background: "linear-gradient(135deg,#0ea5e9,#22c55e)",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 18
            }}>🌿</div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: 0.5 }}>ENV·MONITOR</div>
              <div style={{ fontSize: 10, opacity: 0.4, letterSpacing: 2 }}>INDUSTRIAL SAFETY SYSTEM</div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Clock />
            <OnlineBadge isOnline={isOnline} />
            <div style={{
              padding: "5px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: 1,
              background: `${risk.hex}18`, border: `1px solid ${risk.hex}40`, color: risk.hex
            }}>
              {risk.emoji} {risk.level}
            </div>
            <button
              onClick={() => setPage(p => p === "dashboard" ? "history" : "dashboard")}
              style={{
                padding: "8px 18px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.15)",
                background: "rgba(255,255,255,0.06)", color: "white",
                fontSize: 12, fontWeight: 600, cursor: "pointer",
                transition: "all 0.2s"
              }}
              onMouseEnter={e => e.currentTarget.style.background = "rgba(255,255,255,0.12)"}
              onMouseLeave={e => e.currentTarget.style.background = "rgba(255,255,255,0.06)"}
            >
              {page === "dashboard" ? "📊 History" : "⬅ Dashboard"}
            </button>
          </div>
        </header>

        {page === "history" ? (
          <HistoryDashboard history={history} />
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 380px", gap: 24, padding: "24px 32px", maxWidth: 1700, margin: "0 auto", alignItems: "start" }}>

            {/* ── Left column ── */}
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

              {/* Summary cards */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 14 }}>
                <SummaryCard icon="💨" label="GAS / MQ-2"        value={gasDisplay.toFixed(0)} unit="PPM"  status={gasC.label}  hex={gasC.hex}  />
                <SummaryCard icon="🌡️" label="TEMPERATURE / DHT22" value={data.temperature.toFixed(1)} unit="°C" status={tempC.label} hex={tempC.hex} />
                <SummaryCard icon="💧" label="HUMIDITY / DHT22"  value={data.humidity.toFixed(1)}    unit="%RH" status={humC.label}  hex={humC.hex}  />
              </div>

              {/* Main sensor row */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>

                {/* Gas gauge */}
                <div style={card}>
                  <div style={sectionLabel}>GAS LEAK DETECTION (MQ-2)</div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-around", padding: "8px 0" }}>
                    <GaugeArc value={gasDisplay} max={MAX_PPM} label="CONCENTRATION" unit="PPM" hex={gasC.hex} />
                    <div style={{ flex: 1, paddingLeft: 20 }}>
                      <div style={{ fontSize: 36, fontWeight: 800, color: gasC.hex, fontFamily: "'DM Mono', monospace", lineHeight: 1 }}>
                        {Math.round(gasDisplay)}
                      </div>
                      <div style={{ fontSize: 12, opacity: 0.4, marginTop: 2 }}>PPM</div>
                      <div style={{
                        display: "inline-block", marginTop: 10,
                        padding: "4px 12px", borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: 1,
                        background: `${gasC.hex}18`, color: gasC.hex, border: `1px solid ${gasC.hex}30`
                      }}>{gasC.label}</div>
                      <div style={{ marginTop: 16 }}>
                        {[
                          { th: "ปลอดภัย",   val: "<300 PPM",  hex: "#22c55e" },
                          { th: "เฝ้าระวัง", val: "300-500",   hex: "#eab308" },
                          { th: "อันตราย",  val: ">700 PPM",  hex: "#ef4444" },
                        ].map((row, i) => (
                          <div key={i} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 4, opacity: 0.55 }}>
                            <span style={{ color: row.hex }}>{row.th}</span>
                            <span style={{ fontFamily: "'DM Mono', monospace" }}>{row.val}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div style={{ marginTop: 16 }}>
                    <div style={{ fontSize: 10, opacity: 0.3, letterSpacing: 1.5, marginBottom: 6 }}>HISTORY (30 READINGS)</div>
                    <MiniChart data={history} dataKey="gasPPM" hex={gasC.hex} />
                  </div>
                </div>

                {/* Thermal */}
                <div style={card}>
                  <div style={sectionLabel}>THERMAL IMAGING (MLX90640)</div>
                  <div style={{ borderRadius: 12, overflow: "hidden", background: "rgba(0,0,0,0.3)", minHeight: 200, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {thermalImage
                      ? <img src={thermalImage} alt="thermal" style={{ width: "100%", display: "block", borderRadius: 12 }} />
                      : (
                        <div style={{ textAlign: "center", opacity: 0.3, padding: 40 }}>
                          <div style={{ fontSize: 32, marginBottom: 8 }}>📷</div>
                          <div style={{ fontSize: 12 }}>Waiting for thermal data...</div>
                          <div style={{ fontSize: 10, marginTop: 4, opacity: 0.5 }}>32×24 px · 55°×35° FOV</div>
                        </div>
                      )
                    }
                  </div>
                  <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, fontSize: 11, opacity: 0.45 }}>
                    <div>Resolution: <b>32×24</b></div>
                    <div>FOV: <b>55°×35°</b></div>
                    <div>Accuracy: <b>±1.5°C</b></div>
                  </div>
                </div>

                {/* Temp + Hum radials */}
                <div style={card}>
                  <div style={sectionLabel}>HUMIDITY & TEMPERATURE (DHT22)</div>
                  <div style={{ display: "flex", justifyContent: "space-around", alignItems: "center", padding: "12px 0" }}>
                    <GaugeArc value={data.temperature} max={60}  label="TEMPERATURE" unit="°C"   hex={tempC.hex} />
                    <GaugeArc value={data.humidity}    max={100} label="HUMIDITY"    unit="%RH"  hex={humC.hex}  />
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: 10, opacity: 0.3, letterSpacing: 1.5, marginBottom: 6 }}>TEMPERATURE TREND</div>
                    <MiniChart data={history} dataKey="temperature" hex={tempC.hex} />
                  </div>
                </div>

                {/* Smoke alarm */}
                <div style={{
                  ...card,
                  border: isDanger ? "1px solid rgba(239,68,68,0.5)" : "1px solid rgba(255,255,255,0.08)",
                  animation: isDanger ? "critFlash 1.5s infinite" : "none"
                }}>
                  <div style={sectionLabel}>SMOKE & FIRE ALARM</div>
                  <div style={{ textAlign: "center", padding: "20px 0" }}>
                    <div style={{
                      fontSize: 64, lineHeight: 1,
                      animation: isDanger ? "firePulse 0.8s infinite" : "none",
                      filter: isDanger ? "drop-shadow(0 0 20px #ef4444)" : "none"
                    }}>🔥</div>
                    <div style={{
                      marginTop: 16, fontSize: 18, fontWeight: 800, letterSpacing: 1,
                      color: isDanger ? "#ef4444" : "#22c55e"
                    }}>
                      {isDanger ? "FIRE DETECTED!" : "STATUS: SAFE"}
                    </div>
                    <div style={{ marginTop: 6, fontSize: 11, opacity: 0.4 }}>
                      Digital output · 0=ALARM · 1=SAFE
                    </div>
                    <div style={{
                      marginTop: 16, padding: "8px 20px", borderRadius: 20, display: "inline-block",
                      background: isDanger ? "rgba(239,68,68,0.15)" : "rgba(34,197,94,0.1)",
                      border: `1px solid ${isDanger ? "rgba(239,68,68,0.4)" : "rgba(34,197,94,0.3)"}`,
                      fontSize: 12, fontWeight: 700, color: isDanger ? "#ef4444" : "#22c55e"
                    }}>
                      {isDanger ? "⚠️ EVACUATE NOW" : "✅ All Clear"}
                    </div>
                  </div>
                  <div style={{ fontSize: 11, opacity: 0.3, textAlign: "center", marginTop: 8 }}>
                    Smoke Detector · Photoelectric sensor
                  </div>
                </div>
              </div>

              {/* Alert history */}
              <div style={{
                ...card,
                border: alerts.length > 0 ? "1px solid rgba(239,68,68,0.35)" : "1px solid rgba(255,255,255,0.08)",
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                  <div style={sectionLabel}>🚨 ALERT LOG</div>
                  {alerts.length > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: "#ef4444", background: "rgba(239,68,68,0.1)", padding: "2px 8px", borderRadius: 10 }}>
                      {alerts.length} EVENTS
                    </span>
                  )}
                </div>
                {alerts.length === 0
                  ? <div style={{ textAlign: "center", opacity: 0.3, padding: "16px 0", fontSize: 13 }}>ไม่มีเหตุการณ์ — ระบบปกติ ✅</div>
                  : (
                    <div style={{ maxHeight: 220, overflowY: "auto" }}>
                      {alerts.map((a, i) => <AlertItem key={i} alert={a} />)}
                    </div>
                  )
                }
              </div>

              {/* AI Summary panel */}
              <div style={{
                ...card,
                border: `1px solid ${aiReport ? aiReport.overall.color + "40" : "rgba(34,197,94,0.2)"}`,
              }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 18 }}>🤖</span>
                    <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: 1.5 }}>AI SYSTEM ANALYSIS</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {aiLoading && (
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        {[0, 1, 2].map(i => (
                          <div key={i} style={{
                            width: 5, height: 5, borderRadius: "50%", background: "#22c55e",
                            animation: `onlinePulse 1s infinite`, animationDelay: `${i * 0.2}s`
                          }} />
                        ))}
                        <span style={{ fontSize: 11, opacity: 0.4, marginLeft: 4 }}>AI กำลังวิเคราะห์...</span>
                      </div>
                    )}
                    {aiLastTime && !aiLoading && (
                      <span style={{ fontSize: 10, opacity: 0.3, letterSpacing: 1 }}>อัปเดต {aiLastTime}</span>
                    )}
                  </div>
                </div>
                <AIInsightPanel aiReport={aiReport} aiLoading={aiLoading} aiLastTime={aiLastTime} />
              </div>
            </div>

            {/* ── Right column: AI Chat ── */}
            <AIChatBox sensorData={data} thermalImage={thermalImage} sensorHistory={history} />

          </div>
        )}
      </div>
    </>
  );
}
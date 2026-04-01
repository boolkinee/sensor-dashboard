import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, ReferenceLine
} from "recharts";

// ─────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────
const API_BASE = "http://127.0.0.1:5001";

const RANGE_OPTIONS = ["1H", "6H", "24H", "7D"];

const THRESHOLDS = {
  GAS_DANGER:  350,
  GAS_WARNING: 200,
  TEMP_DANGER:  35,
};

const SENSOR_LIST = [
  { key: "mq2", label: "MQ2 Gas Sensor"      },
  { key: "dht", label: "DHT22 Temp/Humidity" },
  { key: "mlx", label: "MLX90640 Thermal"    },
  { key: "esp", label: "ESP32 Controller"    },
];

const DOWNSAMPLE_LIMIT = 1200;

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

/**
 * แปลง timestamp string → Unix ms (ถูกต้องทุก format)
 *
 * FORMAT ที่รองรับ:
 *   A) "2026-03-27T07:25:00+07:00"  ← มี timezone offset → parse ตรง ✅
 *   B) "2026-03-27T07:25:00"        ← ไม่มี offset → ถือเป็น Bangkok +07:00
 *   C) "2026-03-27 07:25:00"        ← space แทน T, ไม่มี offset → Bangkok
 *   D) "27/3/2569 07:25:00"         ← พุทธศักราช DD/MM/YYYY
 *
 * ❌ ห้ามลบ/บวก 7 ชม เองถ้า string มี offset อยู่แล้ว
 */
function parseServerTime(raw) {
  if (raw == null || raw === "") return null;

  const str = String(raw).trim();

  // ── A) มี timezone offset ติดมาใน string (+07:00, Z, -05:00 ฯลฯ) ──────
  // new Date() รองรับ ISO 8601 with offset โดยตรง → ใช้ได้เลย ไม่ต้องแตะ
  if (/[Zz]$/.test(str) || /[+-]\d{2}:\d{2}$/.test(str)) {
    const ms = new Date(str).getTime();
    if (!isNaN(ms)) return ms;
  }

  // ── B) ISO หรือ MySQL format ไม่มี offset → ถือว่าเป็น Bangkok (UTC+7) ──
  // "2026-03-27T07:25:00" หรือ "2026-03-27 07:25:00"
  const isoMatch = str.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (isoMatch) {
    const [, yyyy, mm, dd, hh, min, ss = "0"] = isoMatch;
    // สร้างเป็น UTC แล้วลบ offset Bangkok (+7h) เพื่อให้ได้เวลา Bangkok จริง
    const utcMs = Date.UTC(+yyyy, +mm - 1, +dd, +hh, +min, +ss);
    const bangkokOffsetMs = 7 * 60 * 60 * 1000;
    return utcMs - bangkokOffsetMs; // shift กลับให้เป็น local Bangkok
  }

  // ── C) DD/MM/YYYY HH:MM:SS (ค.ศ. หรือ พ.ศ.) ─────────────────────────
  const dmyMatch = str.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/
  );
  if (dmyMatch) {
    const [, dd, mm, yyyy, hh, min, ss = "0"] = dmyMatch;
    const year   = +yyyy > 2400 ? +yyyy - 543 : +yyyy; // พ.ศ. → ค.ศ.
    const utcMs  = Date.UTC(year, +mm - 1, +dd, +hh, +min, +ss);
    return utcMs - 7 * 60 * 60 * 1000;
  }

  console.warn("[parseServerTime] ❌ parse fail:", raw);
  return null;
}

/** Normalize row จาก backend → shape เดียวกันเสมอ */
function normalizeRow(d) {
  const time = parseServerTime(d.time ?? d.Time ?? d.timestamp);
  if (time === null) return null;
  return {
    time,
    gas:          Number(Number(d.gas         ?? d.Gas  ?? 0).toFixed(1)),
    temperature:  Number(Number(d.temperature ?? d.Temp ?? 0).toFixed(1)),
    humidity:     Number(Number(d.humidity    ?? d.Hum  ?? 0).toFixed(1)),
    sensorStatus: d.sensor_status ?? d.sensorStatus ?? {},
  };
}

function downsample(arr, limit = DOWNSAMPLE_LIMIT) {
  if (arr.length <= limit) return arr;
  const step = Math.ceil(arr.length / limit);
  return arr.filter((_, i) => i % step === 0);
}

function getGasStatus(gas) {
  if (gas > THRESHOLDS.GAS_DANGER)  return { label: "DANGER",  color: "#FF4D4F", bg: "rgba(255,77,79,0.12)"  };
  if (gas > THRESHOLDS.GAS_WARNING) return { label: "WARNING", color: "#FAAD14", bg: "rgba(250,173,20,0.12)" };
  return                                    { label: "NORMAL",  color: "#00C49F", bg: "rgba(0,196,159,0.12)"  };
}

function formatAxisTime(t, range) {
  const d = new Date(t);
  if (range === "7D")
    return d.toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit" });
  return d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
}

function formatGapText(minutes) {
  if (minutes < 60)   return `${minutes} นาที`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} ชม. ${minutes % 60} นาที`;
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  return `${d} วัน ${h} ชม.`;
}

// ─────────────────────────────────────────────
// SUB-COMPONENTS
// ─────────────────────────────────────────────

function LoadingScreen() {
  return (
    <div style={S.loadingWrap}>
      <div style={S.spinner} />
      <p style={{ color: "#64748b", marginTop: 16, fontSize: 14 }}>กำลังโหลดข้อมูล…</p>
    </div>
  );
}

function ErrorBanner({ message, onRetry }) {
  return (
    <div style={S.errorBanner}>
      <span>⚠️ {message}</span>
      <button onClick={onRetry} style={S.retryBtn}>ลองอีกครั้ง</button>
    </div>
  );
}

function FallbackBanner({ gapMinutes, latestRecord }) {
  return (
    <div style={S.fallbackBanner}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 20 }}>📴</span>
        <div>
          <div style={{ fontWeight: 700, color: "#FCD34D" }}>
            Sensor ออฟไลน์ — แสดงข้อมูลล่าสุดที่มีในระบบ
          </div>
          <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 3 }}>
            ไม่มีข้อมูลใหม่มา{" "}
            <strong style={{ color: "#FAAD14" }}>{formatGapText(gapMinutes)}</strong>
            {latestRecord && (
              <> · บันทึกล่าสุด: {new Date(latestRecord).toLocaleString("th-TH")}</>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ icon, label, value, unit, status }) {
  return (
    <div style={{ ...S.card, borderTop: `3px solid ${status?.color ?? "#1e3a5f"}` }}>
      <div style={S.kpiIcon}>{icon}</div>
      <div style={S.kpiLabel}>{label}</div>
      <div style={S.kpiValue}>
        {value}
        <span style={S.kpiUnit}> {unit}</span>
      </div>
      {status && (
        <div style={{ ...S.kpiBadge, color: status.color, background: status.bg }}>
          {status.label}
        </div>
      )}
    </div>
  );
}

const CustomTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={S.tooltip}>
      <div style={S.tooltipTime}>{new Date(label).toLocaleString("th-TH")}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color, fontSize: 13, marginTop: 4 }}>
          {p.name}: <strong>{p.value}</strong>
        </div>
      ))}
    </div>
  );
};

function AlertPanel({ history }) {
  const alerts = history
    .filter(d => d.gas > THRESHOLDS.GAS_DANGER || d.temperature > THRESHOLDS.TEMP_DANGER)
    .slice(-5).reverse();

  return (
    <div style={S.card}>
      <h3 style={S.panelTitle}>🚨 Alerts</h3>
      {alerts.length === 0
        ? <p style={S.emptyText}>ไม่มี alert ในช่วงนี้ ✓</p>
        : alerts.map((d, i) => (
          <div key={i} style={S.alertRow}>
            <div style={S.alertTime}>{new Date(d.time).toLocaleString("th-TH")}</div>
            {d.gas > THRESHOLDS.GAS_DANGER &&
              <div style={{ color: "#FF4D4F" }}>⛽ Gas High ({d.gas} PPM)</div>}
            {d.temperature > THRESHOLDS.TEMP_DANGER &&
              <div style={{ color: "#FAAD14" }}>🌡 Temp High ({d.temperature} °C)</div>}
          </div>
        ))
      }
    </div>
  );
}

function SensorStatusPanel({ sensorStatus }) {
  return (
    <div style={S.card}>
      <h3 style={S.panelTitle}>📡 Sensor Status</h3>
      {SENSOR_LIST.map(s => {
        const online = Boolean(sensorStatus[s.key]);
        return (
          <div key={s.key} style={S.sensorRow}>
            <span style={{ color: "#cbd5e1" }}>{s.label}</span>
            <span style={{
              ...S.sensorBadge,
              color:      online ? "#00C49F" : "#FF4D4F",
              background: online ? "rgba(0,196,159,0.1)" : "rgba(255,77,79,0.1)",
            }}>
              {online ? "● ONLINE" : "○ OFFLINE"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DataTable({ history }) {
  const rows = [...history].slice(-20).reverse();
  return (
    <div style={{ ...S.card, padding: 0, overflow: "hidden" }}>
      <div style={{ padding: "20px 24px 12px" }}>
        <h3 style={S.panelTitle}>
          📋 Data Table
          <span style={{ fontSize: 12, color: "#475569", fontWeight: 400, marginLeft: 8 }}>
            (ล่าสุด 20 รายการ)
          </span>
        </h3>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={S.table}>
          <thead>
            <tr>
              {["เวลา", "Gas (PPM)", "Temp (°C)", "Humidity (%)"].map(h => (
                <th key={h} style={S.th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((d, i) => {
              const gasDanger  = d.gas         > THRESHOLDS.GAS_DANGER;
              const tempDanger = d.temperature > THRESHOLDS.TEMP_DANGER;
              return (
                <tr key={i} style={{
                  background: gasDanger ? "rgba(255,77,79,0.08)" : i % 2 ? "#0f172a" : "#0a1120"
                }}>
                  <td style={S.td}>{new Date(d.time).toLocaleString("th-TH")}</td>
                  <td style={{ ...S.td, color: gasDanger  ? "#FF4D4F" : "#e2e8f0" }}>{d.gas}</td>
                  <td style={{ ...S.td, color: tempDanger ? "#FAAD14" : "#e2e8f0" }}>{d.temperature}</td>
                  <td style={S.td}>{d.humidity}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// MAIN COMPONENT
// ─────────────────────────────────────────────

export default function ViewHistory() {
  const [history,      setHistory]      = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState(null);
  const [range,        setRange]        = useState("6H");
  const [sensorStatus, setSensorStatus] = useState({});
  const [meta,         setMeta]         = useState({
    is_fallback: false, gap_minutes: 0, latest_record: null
  });
  const abortRef = useRef(null);

  const loadHistory = useCallback(async (selectedRange) => {
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(
        `${API_BASE}/history?range=${selectedRange}`,
        { signal: abortRef.current.signal }
      );
      if (!res.ok) throw new Error(`Server ตอบกลับ ${res.status}`);

      const json = await res.json();

      // รองรับทั้ง { data: [...], is_fallback, ... } และ array เก่า
      const rawData    = Array.isArray(json) ? json : (json.data ?? []);
      const isFallback = json.is_fallback   ?? false;
      const gapMinutes = json.gap_minutes   ?? 0;
      const latestRec  = json.latest_record ?? null;

      if (!Array.isArray(rawData)) throw new Error("รูปแบบข้อมูลไม่ถูกต้อง");

      // ── Debug: ดู time ตัวแรกและผลลัพธ์หลัง parse ──
      if (rawData.length > 0) {
        const sample = rawData[0];
        const parsed = parseServerTime(sample.time);
        console.log(
          "[parseServerTime] sample:",
          sample.time, "→", parsed,
          "→", parsed ? new Date(parsed).toLocaleString("th-TH") : "null"
        );
      }

      const normalized = rawData.map(normalizeRow).filter(Boolean);
      normalized.sort((a, b) => a.time - b.time);
      const final = downsample(normalized);

      if (final.length) {
        setSensorStatus(final.at(-1).sensorStatus ?? {});
      }

      setHistory(final);
      setMeta({ is_fallback: isFallback, gap_minutes: gapMinutes, latest_record: latestRec });

    } catch (err) {
      if (err.name === "AbortError") return;
      console.error("[ViewHistory] error:", err);
      setError(err.message ?? "ไม่สามารถโหลดข้อมูลได้");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory(range);
    return () => abortRef.current?.abort();
  }, [range, loadHistory]);

  const latest    = history.at(-1) ?? null;
  const gasStatus = latest ? getGasStatus(latest.gas) : null;

  return (
    <div style={S.page}>

      {/* HEADER */}
      <div style={S.header}>
        <div>
          <h2 style={S.title}>📊 Environment Monitor History</h2>
          <p style={S.subtitle}>
            {latest
              ? `ข้อมูลล่าสุด: ${new Date(latest.time).toLocaleString("th-TH")}`
              : "ไม่มีข้อมูล"}
          </p>
        </div>
        <div style={S.rangeGroup}>
          {RANGE_OPTIONS.map(r => (
            <button
              key={r}
              onClick={() => setRange(r)}
              style={{ ...S.rangeBtn, ...(range === r ? S.rangeBtnActive : {}) }}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* BANNERS */}
      {error && <ErrorBanner message={error} onRetry={() => loadHistory(range)} />}
      {!loading && meta.is_fallback && (
        <FallbackBanner
          gapMinutes={meta.gap_minutes}
          latestRecord={meta.latest_record}
        />
      )}

      {/* CONTENT */}
      {loading ? <LoadingScreen /> : (
        <>
          {/* KPI CARDS */}
          <div style={S.kpiGrid}>
            <KpiCard
              icon="⛽" label="Gas Level"
              value={latest?.gas ?? 0} unit="PPM"
              status={gasStatus}
            />
            <KpiCard
              icon="🌡" label="Temperature"
              value={latest?.temperature ?? 0} unit="°C"
              status={
                (latest?.temperature ?? 0) > THRESHOLDS.TEMP_DANGER
                  ? { label: "HIGH",   color: "#FAAD14", bg: "rgba(250,173,20,0.12)" }
                  : { label: "NORMAL", color: "#00C49F", bg: "rgba(0,196,159,0.12)"  }
              }
            />
            <KpiCard
              icon="💧" label="Humidity"
              value={latest?.humidity ?? 0} unit="%"
            />
            <KpiCard
              icon="📈" label="Data Points"
              value={history.length.toLocaleString()} unit="records"
            />
          </div>

          {/* GRAPH */}
          {history.length === 0
            ? (
              <div style={S.emptyGraph}>
                <div style={{ fontSize: 48 }}>📭</div>
                <p>ไม่มีข้อมูลสำหรับช่วง {range} นี้</p>
              </div>
            )
            : (
              <div style={S.chartWrap}>
                <ResponsiveContainer width="100%" height={380}>
                  <LineChart data={history} margin={{ top: 8, right: 24, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" strokeDasharray="4 4" />
                    <XAxis
                      dataKey="time"
                      type="number"
                      domain={["dataMin", "dataMax"]}
                      tick={{ fill: "#64748b", fontSize: 12 }}
                      tickFormatter={t => formatAxisTime(t, range)}
                      tickCount={8}
                    />
                    <YAxis tick={{ fill: "#64748b", fontSize: 12 }} />
                    <Tooltip content={<CustomTooltip />} />
                    <Legend
                      formatter={v => (
                        <span style={{ color: "#94a3b8", fontSize: 13 }}>{v}</span>
                      )}
                    />
                    <ReferenceLine
                      y={THRESHOLDS.GAS_DANGER}
                      stroke="#FF4D4F"
                      strokeDasharray="6 3"
                      label={{ value: "⚠ Danger", fill: "#FF4D4F", fontSize: 11 }}
                    />
                    <Line type="monotone" dataKey="gas"
                      name="Gas (PPM)"    stroke="#00C49F" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                    <Line type="monotone" dataKey="humidity"
                      name="Humidity (%)" stroke="#3B82F6" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                    <Line type="monotone" dataKey="temperature"
                      name="Temp (°C)"    stroke="#F97316" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )
          }

          {/* ALERTS + SENSOR STATUS */}
          <div style={S.twoCol}>
            <AlertPanel history={history} />
            <SensorStatusPanel sensorStatus={sensorStatus} />
          </div>

          {/* DATA TABLE */}
          {history.length > 0 && <DataTable history={history} />}
        </>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────
const S = {
  page: {
    minHeight: "100vh",
    background: "#060d1a",
    padding: "32px 40px",
    color: "white",
    fontFamily: "'Inter', 'Segoe UI', sans-serif",
    boxSizing: "border-box",
  },
  header: {
    display: "flex", justifyContent: "space-between",
    alignItems: "flex-start", flexWrap: "wrap", gap: 16, marginBottom: 20,
  },
  title:    { fontSize: 22, fontWeight: 700, color: "#f1f5f9", margin: 0 },
  subtitle: { fontSize: 13, color: "#64748b", margin: "4px 0 0" },
  rangeGroup: { display: "flex", gap: 8, flexWrap: "wrap" },
  rangeBtn: {
    padding: "7px 18px", borderRadius: 8,
    border: "1px solid #1e293b", background: "#0f172a",
    color: "#64748b", fontSize: 13, fontWeight: 600,
    cursor: "pointer", transition: "all .15s ease",
  },
  rangeBtnActive: { background: "#00C49F", border: "1px solid #00C49F", color: "#000" },
  fallbackBanner: {
    background: "rgba(250,173,20,0.08)", border: "1px solid rgba(250,173,20,0.3)",
    borderRadius: 10, padding: "14px 20px", marginBottom: 20,
  },
  errorBanner: {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    background: "rgba(255,77,79,0.1)", border: "1px solid rgba(255,77,79,0.3)",
    borderRadius: 10, padding: "12px 20px", marginBottom: 20,
    fontSize: 14, color: "#fca5a5",
  },
  retryBtn: {
    background: "#FF4D4F", border: "none", color: "white",
    padding: "6px 14px", borderRadius: 6, cursor: "pointer", fontSize: 13, fontWeight: 600,
  },
  kpiGrid: {
    display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: 16, marginBottom: 20,
  },
  card: {
    background: "#0d1a2d", borderRadius: 14,
    padding: "20px 24px", border: "1px solid #1e293b",
  },
  kpiIcon:  { fontSize: 22, marginBottom: 8 },
  kpiLabel: {
    fontSize: 11, color: "#64748b", fontWeight: 600,
    textTransform: "uppercase", letterSpacing: "0.06em",
  },
  kpiValue: { fontSize: 30, fontWeight: 800, color: "#f1f5f9", lineHeight: 1.2, margin: "6px 0" },
  kpiUnit:  { fontSize: 14, fontWeight: 400, color: "#94a3b8" },
  kpiBadge: {
    display: "inline-block", fontSize: 11, fontWeight: 700,
    padding: "3px 10px", borderRadius: 20, marginTop: 4, letterSpacing: "0.06em",
  },
  chartWrap: {
    background: "#0d1a2d", borderRadius: 14, border: "1px solid #1e293b",
    padding: "20px 12px 12px", marginBottom: 20,
  },
  emptyGraph: {
    textAlign: "center", padding: "60px 0", color: "#475569",
    background: "#0d1a2d", borderRadius: 14, border: "1px solid #1e293b", marginBottom: 20,
  },
  twoCol: {
    display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
    gap: 16, marginBottom: 20,
  },
  panelTitle: { fontSize: 15, fontWeight: 700, color: "#e2e8f0", margin: "0 0 14px" },
  emptyText:  { color: "#475569", fontSize: 14 },
  alertRow: {
    background: "rgba(255,77,79,0.08)", border: "1px solid rgba(255,77,79,0.2)",
    borderRadius: 8, padding: "10px 12px", marginBottom: 8, fontSize: 13,
  },
  alertTime: { color: "#64748b", fontSize: 11, marginBottom: 4 },
  sensorRow: {
    display: "flex", justifyContent: "space-between", alignItems: "center",
    padding: "10px 0", borderBottom: "1px solid #1e293b", fontSize: 13,
  },
  sensorBadge: {
    fontSize: 11, fontWeight: 700, padding: "3px 10px",
    borderRadius: 20, letterSpacing: "0.04em",
  },
  table:  { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: {
    padding: "12px 16px", textAlign: "left", background: "#0a1120",
    color: "#64748b", fontWeight: 600, fontSize: 11,
    textTransform: "uppercase", letterSpacing: "0.06em", borderBottom: "1px solid #1e293b",
  },
  td: { padding: "11px 16px", color: "#e2e8f0", borderBottom: "1px solid #0f172a" },
  tooltip: {
    background: "#0a1120", border: "1px solid #1e293b", borderRadius: 10,
    padding: "12px 16px", fontSize: 13, boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
  },
  tooltipTime: { color: "#94a3b8", fontSize: 11, marginBottom: 6, fontWeight: 600 },
  loadingWrap: {
    display: "flex", flexDirection: "column",
    alignItems: "center", justifyContent: "center", minHeight: 320,
  },
  spinner: {
    width: 40, height: 40,
    border: "3px solid #1e293b", borderTop: "3px solid #00C49F",
    borderRadius: "50%", animation: "spin 0.8s linear infinite",
  },
};

// inject @keyframes spin
if (typeof document !== "undefined") {
  const id = "vh-keyframes";
  if (!document.getElementById(id)) {
    const s = document.createElement("style");
    s.id = id;
    s.textContent = `@keyframes spin { to { transform: rotate(360deg); } }`;
    document.head.appendChild(s);
  }
}
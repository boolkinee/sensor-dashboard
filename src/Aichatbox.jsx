import { useEffect, useState, useRef, useCallback } from "react";

// ─── Constants ────────────────────────────────────────────────────────────────
const API_BASE = "http://127.0.0.1:5001";

// ─── Helpers ──────────────────────────────────────────────────────────────────
function getNowStrings() {
  const now = new Date();
  return {
    dateStr: now.toLocaleDateString("th-TH", { year: "numeric", month: "long", day: "numeric", weekday: "long" }),
    timeStr: now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  };
}

function classifyGas(ppm) {
  if (ppm > 700) return { label: "DANGER",   hex: "#ef4444", th: "อันตราย — ต้องอพยพทันที",      detail: "เกินเกณฑ์ OSHA PEL ความเสี่ยงระเบิด/ขาดอากาศ" };
  if (ppm > 500) return { label: "WARNING",  hex: "#f97316", th: "เฝ้าระวัง — ระดับน่าเป็นห่วง", detail: "ใกล้เกณฑ์อันตราย ควรเปิดระบายอากาศและหาแหล่งก๊าซ" };
  if (ppm > 300) return { label: "ELEVATED", hex: "#eab308", th: "สูงกว่าปกติ — ควรติดตาม",      detail: "สูงกว่าค่าพื้นฐาน อาจมีการรั่วเล็กน้อย" };
  return               { label: "SAFE",      hex: "#22c55e", th: "ปกติ — ปลอดภัย",              detail: "อยู่ในระดับที่ยอมรับได้ตามมาตรฐานสากล" };
}

function classifyTemp(t) {
  if (t > 45) return { label: "CRITICAL", hex: "#ef4444", th: "วิกฤต — ร้อนอันตราย",      detail: "เสี่ยงความเสียหายต่ออุปกรณ์และไฟไหม้" };
  if (t > 35) return { label: "HIGH",     hex: "#f97316", th: "สูงผิดปกติ — ควรตรวจสอบ", detail: "เกินขีดอุปกรณ์อิเล็กทรอนิกส์ส่วนใหญ่" };
  if (t > 30) return { label: "WARM",     hex: "#eab308", th: "อุ่น — ยังยอมรับได้",      detail: "ขีดบนของช่วงที่ยอมรับ ควรตรวจสอบการระบายอากาศ" };
  if (t < 10) return { label: "COLD",     hex: "#38bdf8", th: "เย็นผิดปกติ",              detail: "อาจส่งผลต่อแบตเตอรี่และอุปกรณ์บางประเภท" };
  return             { label: "NORMAL",   hex: "#22c55e", th: "ปกติ — เหมาะสม",          detail: "อยู่ในช่วงอุณหภูมิเหมาะสมสำหรับอุปกรณ์" };
}

function classifyHum(h) {
  if (h > 85) return { label: "HIGH",   hex: "#ef4444", th: "ชื้นมาก — เสี่ยงไฟฟ้าลัดวงจร", detail: "เสี่ยงเชื้อรา การกัดกร่อน และไฟฟ้าลัดวงจร" };
  if (h > 70) return { label: "HUMID",  hex: "#f97316", th: "ค่อนข้างชื้น — ควรระวัง",     detail: "เกินค่าแนะนำ ASHRAE (30-70%)" };
  if (h < 20) return { label: "DRY",    hex: "#ef4444", th: "แห้งมาก — เสี่ยงไฟฟ้าสถิต",  detail: "เสี่ยง ESD ทำลายวงจรอิเล็กทรอนิกส์" };
  if (h < 30) return { label: "LOW",    hex: "#eab308", th: "ค่อนข้างแห้ง — ควรตรวจสอบ",  detail: "ใกล้ขีดต่ำสุด ควรพิจารณาเพิ่มความชื้น" };
  return             { label: "NORMAL", hex: "#22c55e", th: "ปกติ — เหมาะสม",            detail: "อยู่ในช่วงที่แนะนำ ASHRAE (30-70%RH)" };
}

function overallRisk({ temperature, humidity, gasPPM, smoke }) {
  if (smoke === 0)                                        return { level: "CRITICAL", hex: "#ef4444", emoji: "🚨", th: "วิกฤต — ตรวจพบควัน/ไฟ" };
  if (gasPPM > 700)                                       return { level: "DANGER",   hex: "#ef4444", emoji: "🔴", th: "อันตรายสูง — ก๊าซเกินเกณฑ์" };
  if (gasPPM > 500 || temperature > 40)                  return { level: "HIGH",     hex: "#f97316", emoji: "🟠", th: "ความเสี่ยงสูง — ต้องดำเนินการ" };
  if (gasPPM > 300 || temperature > 35 || humidity > 80) return { level: "MODERATE", hex: "#eab308", emoji: "🟡", th: "ความเสี่ยงปานกลาง — ควรติดตาม" };
  return                                                  { level: "LOW",      hex: "#22c55e", emoji: "🟢", th: "ความเสี่ยงต่ำ — ระบบปกติ" };
}

// ─── System prompt builder ────────────────────────────────────────────────────
function buildSystemPrompt(sensorData, thermalImage, sensorHistory) {
  const { temperature, humidity, gasPPM, smoke } = sensorData;
  const { dateStr, timeStr } = getNowStrings();

  const gas  = classifyGas(gasPPM);
  const temp = classifyTemp(temperature);
  const hum  = classifyHum(humidity);
  const risk = overallRisk(sensorData);

  let trendText = "ไม่มีข้อมูล history";
  if (sensorHistory && sensorHistory.length >= 3) {
    const recent = sensorHistory.slice(-5);
    const dGas  = (recent[recent.length - 1]?.gasPPM || 0)      - (recent[0]?.gasPPM || 0);
    const dTemp = (recent[recent.length - 1]?.temperature || 0)  - (recent[0]?.temperature || 0);
    const dHum  = (recent[recent.length - 1]?.humidity || 0)     - (recent[0]?.humidity || 0);
    trendText =
      `ก๊าซ: ${dGas > 5 ? "เพิ่มขึ้น" : dGas < -5 ? "ลดลง" : "คงที่"} (${dGas >= 0 ? "+" : ""}${dGas.toFixed(1)} PPM)\n` +
      `อุณหภูมิ: ${dTemp > 1 ? "เพิ่มขึ้น" : dTemp < -1 ? "ลดลง" : "คงที่"} (${dTemp >= 0 ? "+" : ""}${dTemp.toFixed(1)}°C)\n` +
      `ความชื้น: ${dHum > 3 ? "เพิ่มขึ้น" : dHum < -3 ? "ลดลง" : "คงที่"} (${dHum >= 0 ? "+" : ""}${dHum.toFixed(1)}%RH)`;
  }

  return `คุณคือ AI วิศวกรผู้เชี่ยวชาญระบบ Safety & Environmental Monitoring ระดับมืออาชีพ

════ วันที่และเวลา (Real-time) ════
วันที่: ${dateStr} | เวลา: ${timeStr}
เมื่อถูกถามเรื่องเวลา/วันที่ ตอบจากนี้ทันที ห้ามบอกว่าไม่รู้

════ ค่าเซ็นเซอร์ REAL-TIME ════

[MQ-2] ก๊าซ/ควัน
  ค่า: ${gasPPM.toFixed(1)} PPM | สถานะ: ${gas.label} — ${gas.th}
  รายละเอียด: ${gas.detail}
  มาตรฐาน: ปกติ <300 | เฝ้าระวัง 300-500 | อันตราย >700 | NIOSH IDLH >2000 PPM

[DHT22] อุณหภูมิ
  ค่า: ${temperature.toFixed(1)} °C (${(temperature * 9 / 5 + 32).toFixed(1)} °F) | สถานะ: ${temp.label} — ${temp.th}
  รายละเอียด: ${temp.detail}
  มาตรฐาน: ASHRAE Comfort 18-26°C

[DHT22] ความชื้น
  ค่า: ${humidity.toFixed(1)} %RH | สถานะ: ${hum.label} — ${hum.th}
  รายละเอียด: ${hum.detail}
  มาตรฐาน: ASHRAE 55 แนะนำ 30-60%RH

[Smoke] ควัน/ไฟ
  สถานะ: ${smoke === 0 ? "ALARM — ตรวจพบควัน/ไฟ!" : "SAFE — ไม่พบควัน"}
  หลักการ: 0=ALARM, 1=SAFE

[MLX90640] Thermal Camera
  สถานะ: ${thermalImage ? "มีภาพปัจจุบัน — วิเคราะห์ได้" : "ไม่มีภาพ"}
  สเปค: 32×24 pixel | 55°×35° FOV | ความละเอียด 0.1°C

════ ความเสี่ยงรวม ════
${risk.emoji} ${risk.level} — ${risk.th}

════ แนวโน้ม ════
${trendText}

════ กฎการตอบ ════
1. ใช้ตัวเลขจริงจากเซ็นเซอร์เสมอ
2. ตอบภาษาไทย มีโครงสร้าง ใช้ emoji ช่วยอ่าน
3. ทุกคำตอบ: ค่าปัจจุบัน → วิเคราะห์ → คำแนะนำ
4. เปรียบเทียบมาตรฐาน WHO/OSHA/ASHRAE เมื่อเกี่ยวข้อง
5. ถ้าค่าผิดปกติ ระบุ: สาเหตุ + ขั้นตอนแก้ไข + ความเร่งด่วน
6. คำนวณ heat index, dew point, absolute humidity ได้เมื่อถูกถาม
7. อธิบายหลักการทำงาน/สเปคเซ็นเซอร์แต่ละตัวได้`;
}

// ─── Message renderer ─────────────────────────────────────────────────────────
function MessageBubble({ msg }) {
  const isUser = msg.role === "user";

  const renderAIText = (text) =>
    text.split("\n").map((line, i) => {
      if (line.match(/^[═=─]{3,}/))
        return <div key={i} style={{ borderTop: "1px solid rgba(255,255,255,0.08)", margin: "8px 0 6px" }} />;

      if (/^[📊⚠️🔴🟠🟡🟢🚨📈📉✅❌🌡️💧🔥💨🛠️📋🕐🌍🧪⚡🔬🛡️⭕🟣🔵🟤].{0,50}[:：]/.test(line))
        return <div key={i} style={{ fontWeight: 700, color: "#22c55e", marginTop: 10, marginBottom: 3, fontSize: 13 }}>{line}</div>;

      if (/^\s{2,}\S/.test(line) && line.includes(":")) {
        const ci = line.indexOf(":");
        return (
          <div key={i} style={{ fontSize: 12.5, lineHeight: 1.7, display: "flex", gap: 6 }}>
            <span style={{ color: "rgba(255,255,255,0.35)", fontFamily: "monospace", flexShrink: 0 }}>{line.slice(0, ci + 1)}</span>
            <span style={{ color: "rgba(255,255,255,0.9)" }}>{line.slice(ci + 1)}</span>
          </div>
        );
      }

      if (/^[-•▪]\s/.test(line.trim()))
        return (
          <div key={i} style={{ fontSize: 13, lineHeight: 1.7, paddingLeft: 12 }}>
            <span style={{ color: "#22c55e", marginRight: 6 }}>›</span>
            {line.trim().slice(2)}
          </div>
        );

      if (!line.trim()) return <div key={i} style={{ height: 5 }} />;
      return <div key={i} style={{ fontSize: 13, lineHeight: 1.75, color: "rgba(255,255,255,0.9)" }}>{line}</div>;
    });

  return (
    <div style={{ display: "flex", justifyContent: isUser ? "flex-end" : "flex-start", marginBottom: 12, alignItems: "flex-start" }}>
      {!isUser && (
        <div style={{
          width: 28, height: 28, borderRadius: "50%", flexShrink: 0, marginRight: 8,
          background: "linear-gradient(135deg,#0ea5e9,#22c55e)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 10, fontWeight: 800, color: "#fff",
          boxShadow: "0 0 12px rgba(34,197,94,0.3)"
        }}>AI</div>
      )}
      <div style={{
        maxWidth: "80%", padding: "10px 14px",
        borderRadius: isUser ? "16px 16px 4px 16px" : "4px 16px 16px 16px",
        background: isUser ? "linear-gradient(135deg,#0ea5e9,#0369a1)" : "rgba(255,255,255,0.05)",
        color: "white",
        border: isUser ? "none" : "1px solid rgba(255,255,255,0.09)",
        boxShadow: isUser ? "0 4px 15px rgba(14,165,233,0.25)" : "none",
      }}>
        {isUser
          ? <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{msg.text}</div>
          : renderAIText(msg.text)
        }
        {msg.time && (
          <div style={{ fontSize: 10, opacity: 0.3, marginTop: 6, textAlign: "right" }}>{msg.time}</div>
        )}
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
      <div style={{
        width: 28, height: 28, borderRadius: "50%",
        background: "linear-gradient(135deg,#0ea5e9,#22c55e)",
        display: "flex", alignItems: "center", justifyContent: "center",
        fontSize: 10, fontWeight: 800, color: "#fff", flexShrink: 0
      }}>AI</div>
      <div style={{
        padding: "10px 16px", background: "rgba(255,255,255,0.05)",
        borderRadius: "4px 16px 16px 16px", border: "1px solid rgba(255,255,255,0.08)",
        display: "flex", gap: 5, alignItems: "center"
      }}>
        {[0, 1, 2].map(i => (
          <div key={i} style={{
            width: 6, height: 6, borderRadius: "50%", background: "#22c55e",
            animation: "bounce 1.2s infinite", animationDelay: `${i * 0.2}s`, opacity: 0.7
          }} />
        ))}
        <style>{`@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-6px)}}`}</style>
        <span style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", marginLeft: 4 }}>กำลังวิเคราะห์...</span>
      </div>
    </div>
  );
}

function SensorSnapshotBar({ sensorData }) {
  const { temperature, humidity, gasPPM, smoke } = sensorData;
  const gas  = classifyGas(gasPPM);
  const temp = classifyTemp(temperature);
  const hum  = classifyHum(humidity);

  const items = [
    { icon: "💨", label: "GAS",   value: `${gasPPM.toFixed(0)} PPM`,      color: gas.hex,                           },
    { icon: "🌡️", label: "TEMP",  value: `${temperature.toFixed(1)}°C`,    color: temp.hex,                          },
    { icon: "💧", label: "HUM",   value: `${humidity.toFixed(0)}%RH`,      color: hum.hex,                           },
    { icon: "🔥", label: "SMOKE", value: smoke === 0 ? "ALARM!" : "SAFE",  color: smoke === 0 ? "#ef4444" : "#22c55e" },
  ];

  return (
    <div style={{
      display: "grid", gridTemplateColumns: "repeat(4,1fr)",
      borderBottom: "1px solid rgba(255,255,255,0.07)",
      background: "rgba(0,0,0,0.2)"
    }}>
      {items.map((item, i) => (
        <div key={i} style={{
          textAlign: "center", padding: "8px 4px",
          borderRight: i < 3 ? "1px solid rgba(255,255,255,0.05)" : "none"
        }}>
          <div style={{ fontSize: 12 }}>{item.icon}</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: item.color, fontFamily: "'DM Mono', monospace", marginTop: 2 }}>
            {item.value}
          </div>
          <div style={{ fontSize: 9, opacity: 0.35, letterSpacing: 1, marginTop: 1 }}>{item.label}</div>
        </div>
      ))}
    </div>
  );
}

// ─── Quick actions ────────────────────────────────────────────────────────────
const QUICK_ACTIONS = [
  { label: "🕐 ค่าเซ็นเซอร์ตอนนี้",    msg: "บอกค่าเซ็นเซอร์ทุกตัว ณ เวลานี้ พร้อมวิเคราะห์ว่าตัวไหนผิดปกติหรือน่าเป็นห่วงบ้าง" },
  { label: "📋 รายงานสถานะเต็ม",         msg: "ขอรายงานสถานะระบบแบบละเอียด:\n1. ภาพรวมความปลอดภัย\n2. วิเคราะห์แต่ละเซ็นเซอร์\n3. ประเมิน correlation\n4. Action plan เร่งด่วน" },
  { label: "🌡️ วิเคราะห์ Thermal",       msg: "วิเคราะห์ภาพ thermal camera ละเอียด ระบุจุดร้อนสูงสุด/ต่ำสุด pattern และจุดที่น่ากังวล" },
  { label: "⚠️ ประเมินความเสี่ยง",       msg: "ประเมินความเสี่ยงรวมของระบบ: ไฟไหม้/ก๊าซรั่ว ต่ออุปกรณ์ ต่อสุขภาพ (คะแนน 1-10 พร้อม priority action)" },
  { label: "📈 แนวโน้ม & คาดการณ์",      msg: "วิเคราะห์แนวโน้มจาก history และคาดการณ์ว่าถ้าค่าเปลี่ยนแปลงต่อเนื่องจะเกิดอะไรขึ้น" },
  { label: "🌍 เทียบมาตรฐานสากล",        msg: "เปรียบเทียบค่าเซ็นเซอร์ทุกตัวกับมาตรฐาน WHO, OSHA, ASHRAE, NIOSH และมาตรฐานไทย" },
  { label: "🔬 อธิบายการทำงานเซ็นเซอร์", msg: "อธิบายหลักการทำงานของ MQ-2, DHT22, MLX90640, Smoke sensor ว่าทำงานอย่างไร มีข้อจำกัดอะไรบ้าง" },
  { label: "🛠️ แผน Maintenance",          msg: "แนะนำแผน maintenance เซ็นเซอร์ทุกตัว รวมถึง calibration ตรวจสอบเป็นระยะ และอายุการใช้งาน" },
];

const WELCOME = `สวัสดีครับ! ผมคือ AI วิศวกรระบบ Safety Monitoring 🤖

วิเคราะห์ได้ทุกเรื่องเกี่ยวกับเซ็นเซอร์:
📊 MQ-2, DHT22, MLX90640, Smoke sensor พร้อมสาเหตุ ความเสี่ยง คำแนะนำ
🌡️ ภาพ thermal หาจุดร้อนผิดปกติและ pattern การกระจาย
⚠️ ประเมินความเสี่ยงรวมและ correlation ระหว่างเซ็นเซอร์
📈 วิเคราะห์แนวโน้มและคาดการณ์สถานการณ์
🌍 เปรียบเทียบมาตรฐาน WHO / OSHA / ASHRAE / มาตรฐานไทย

กดปุ่มด้านล่างหรือพิมพ์คำถามได้เลยครับ`;

// ─── Main component ───────────────────────────────────────────────────────────
export default function AIChatBox({ sensorData, thermalImage, sensorHistory }) {
  const [messages, setMessages] = useState([{ role: "assistant", text: WELCOME, time: getNowStrings().timeStr }]);
  const [input,    setInput]    = useState("");
  const [loading,  setLoading]  = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const sendMessage = useCallback(async (text) => {
    const userText = (text !== undefined ? text : input).trim();
    if (!userText || loading) return;
    setInput("");

    const { timeStr } = getNowStrings();
    setMessages(prev => [...prev, { role: "user", text: userText, time: timeStr }]);
    setLoading(true);

    try {
      const history = messages.slice(1).map(m => ({
        role:    m.role === "assistant" ? "assistant" : "user",
        content: m.text
      }));

      const thermalKws = ["thermal","ภาพ","กล้อง","ความร้อน","mlx","จุดร้อน","infrared","อินฟราเรด","hotspot","heat","pattern","การกระจาย"];
      const isThermalQ = thermalKws.some(k => userText.toLowerCase().includes(k));

      let userContent;
      if (thermalImage && isThermalQ) {
        const b64 = thermalImage.startsWith("data:") ? thermalImage.split(",")[1] : thermalImage;
        userContent = [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
          { type: "text",  text: `${userText}\n\n[ภาพ thermal จาก MLX90640 ณ เวลา ${timeStr} | อุณหภูมิห้อง: ${sensorData.temperature.toFixed(1)}°C | ก๊าซ: ${sensorData.gasPPM.toFixed(0)} PPM]` }
        ];
      } else {
        userContent = userText;
      }

      history.push({ role: "user", content: userContent });

      const res = await fetch(`${API_BASE}/ai`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system:     buildSystemPrompt(sensorData, thermalImage, sensorHistory),
          messages:   history,
          max_tokens: 2000
        })
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const result  = await res.json();
      const aiText  = result.content?.map(c => c.text || "").join("") || "ไม่สามารถรับคำตอบได้";

      setMessages(prev => [...prev, { role: "assistant", text: aiText, time: getNowStrings().timeStr }]);
    } catch (err) {
      setMessages(prev => [...prev, {
        role: "assistant",
        text: `❌ เกิดข้อผิดพลาด: ${err.message}\nกรุณาตรวจสอบการเชื่อมต่อ server (${API_BASE})`,
        time: getNowStrings().timeStr
      }]);
    }

    setLoading(false);
  }, [input, loading, messages, sensorData, thermalImage, sensorHistory]);

  const risk = overallRisk(sensorData);

  return (
    <div style={{
      background: "rgba(255,255,255,0.03)", backdropFilter: "blur(20px)",
      borderRadius: 18, border: "1px solid rgba(255,255,255,0.08)",
      display: "flex", flexDirection: "column",
      height: "calc(100vh - 120px)", position: "sticky", top: 88, overflow: "hidden",
      boxShadow: "0 8px 40px rgba(0,0,0,0.35)",
      fontFamily: "'Plus Jakarta Sans', sans-serif"
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');
        @keyframes pulseDot{0%,100%{opacity:1;transform:scale(1)}50%{opacity:0.35;transform:scale(1.4)}}
      `}</style>

      {/* Header */}
      <div style={{
        padding: "12px 16px",
        borderBottom: "1px solid rgba(255,255,255,0.07)",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        background: "rgba(0,0,0,0.25)"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{
            width: 8, height: 8, borderRadius: "50%",
            background: risk.hex, boxShadow: `0 0 8px ${risk.hex}`,
            animation: ["CRITICAL","DANGER"].includes(risk.level) ? "pulseDot 1s infinite" : "none"
          }} />
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1.5 }}>AI SAFETY ENGINEER</span>
        </div>
        <div style={{
          fontSize: 10, padding: "3px 10px", borderRadius: 10,
          background: `${risk.hex}18`, border: `1px solid ${risk.hex}40`,
          color: risk.hex, fontWeight: 700, letterSpacing: 1
        }}>
          {risk.emoji} {risk.level}
        </div>
      </div>

      {/* Sensor snapshot */}
      <SensorSnapshotBar sensorData={sensorData} />

      {/* Messages */}
      <div style={{
        flex: 1, overflowY: "auto", padding: "14px 12px",
        display: "flex", flexDirection: "column",
        scrollbarWidth: "thin", scrollbarColor: "rgba(255,255,255,0.07) transparent"
      }}>
        {messages.map((m, i) => <MessageBubble key={i} msg={m} />)}
        {loading && <TypingIndicator />}
        <div ref={bottomRef} />
      </div>

      {/* Quick actions */}
      <div style={{
        padding: "8px 10px 6px",
        display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4,
        borderTop: "1px solid rgba(255,255,255,0.06)",
        background: "rgba(0,0,0,0.2)"
      }}>
        <div style={{ gridColumn: "1/-1", fontSize: 9, opacity: 0.3, letterSpacing: 1.5, paddingLeft: 2, marginBottom: 3 }}>
          QUICK ACTIONS
        </div>
        {QUICK_ACTIONS.map((a, i) => (
          <button key={i}
            onClick={() => sendMessage(a.msg)}
            disabled={loading}
            style={{
              padding: "6px 8px", borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.09)",
              background: "rgba(255,255,255,0.03)",
              color: "rgba(255,255,255,0.75)", fontSize: 11, cursor: "pointer",
              textAlign: "left", lineHeight: 1.4, transition: "all 0.15s",
              fontFamily: "'Plus Jakarta Sans', sans-serif",
              opacity: loading ? 0.45 : 1,
            }}
            onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,255,255,0.08)"; e.currentTarget.style.color = "white"; }}
            onMouseLeave={e => { e.currentTarget.style.background = "rgba(255,255,255,0.03)"; e.currentTarget.style.color = "rgba(255,255,255,0.75)"; }}
          >
            {a.label}
          </button>
        ))}
      </div>

      {/* Input row */}
      <div style={{
        padding: "10px 12px", display: "flex", gap: 8,
        borderTop: "1px solid rgba(255,255,255,0.07)",
        background: "rgba(0,0,0,0.25)"
      }}>
        <input
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
          placeholder="ถามอะไรก็ได้เกี่ยวกับเซ็นเซอร์และระบบ..."
          disabled={loading}
          style={{
            flex: 1, padding: "9px 14px", borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.1)",
            background: "rgba(255,255,255,0.05)",
            color: "white", fontSize: 13, outline: "none",
            fontFamily: "'Plus Jakarta Sans', sans-serif",
            transition: "border-color 0.2s"
          }}
          onFocus={e => e.target.style.borderColor = "rgba(34,197,94,0.5)"}
          onBlur={e  => e.target.style.borderColor = "rgba(255,255,255,0.1)"}
        />
        <button
          onClick={() => sendMessage()}
          disabled={loading || !input.trim()}
          style={{
            padding: "9px 18px", borderRadius: 12, border: "none",
            background: loading || !input.trim()
              ? "rgba(255,255,255,0.08)"
              : "linear-gradient(135deg,#0ea5e9,#22c55e)",
            color: loading || !input.trim() ? "rgba(255,255,255,0.3)" : "#fff",
            fontWeight: 700, cursor: loading || !input.trim() ? "default" : "pointer",
            fontSize: 13, whiteSpace: "nowrap", transition: "all 0.2s",
            fontFamily: "'Plus Jakarta Sans', sans-serif"
          }}
        >
          {loading ? "..." : "ส่ง"}
        </button>
      </div>
    </div>
  );
}
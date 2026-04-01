import express from "express";
import axios from "axios";
import cors from "cors";

const app = express();
app.use(cors());
app.use(express.json());

const CHANNEL_ACCESS_TOKEN = "ใส่ของจริง";
const USER_ID = "USER_ID_ปลายทาง";

// ✅ กันยิงซ้ำ (cooldown)
let lastAlertTime = 0;
const COOLDOWN = 60000; // 1 นาที

// ================= SEND LINE =================

const sendLine = async (message) => {
  try {
    await axios.post(
      "https://api.line.me/v2/bot/message/push",
      {
        to: USER_ID,
        messages: [{ type: "text", text: message }]
      },
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}`
        }
      }
    );

    console.log("📩 Sent LINE:", message);

  } catch (error) {
    console.error("❌ LINE ERROR:", error.response?.data || error.message);
  }
};

// ================= API MANUAL =================

app.post("/send-line", async (req, res) => {
  const { message } = req.body;
  await sendLine(message);
  res.json({ success: true });
});

// ================= AUTO ALERT =================

app.post("/alert", async (req, res) => {

  const { gas, temperature, sensor_status } = req.body;

  const now = Date.now();

  if (now - lastAlertTime < COOLDOWN) {
    return res.json({ message: "cooldown..." });
  }

  let messages = [];

  // 🔥 GAS
  if (gas > 350) {
    messages.push(`🚨 Gas อันตราย: ${gas} PPM`);
  }

  // 🌡 TEMP
  if (temperature > 35) {
    messages.push(`🌡 อุณหภูมิสูง: ${temperature} °C`);
  }

  // 🔌 SENSOR OFFLINE
  if (sensor_status) {
    Object.entries(sensor_status).forEach(([key, val]) => {
      if (!val) {
        messages.push(`❌ ${key.toUpperCase()} OFFLINE`);
      }
    });
  }

  // 🚀 ส่งจริง
  if (messages.length > 0) {

    const text = "⚠️ ALERT\n\n" + messages.join("\n");

    await sendLine(text);

    lastAlertTime = now;
  }

  res.json({ success: true });
});

// ================= RUN =================

app.listen(5000, () =>
  console.log("🚀 Line Server Running on 5000")
);
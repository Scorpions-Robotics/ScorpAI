// server/src/server.js
import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

import { makeOpenAIClient } from "./openai.js";
import { MAIN_SYS_PROMPT } from "./prompts.js";

const app = express();

// JSON parser
app.use(express.json({ limit: "1mb" }));

// Invalid JSON yakala
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  next(err);
});

const client = makeOpenAIClient();
const PORT = Number(process.env.PORT || 3000);

// ---- Short-term memory (in-memory)
const chatMemory = new Map(); // sessionId -> [{role, content}, ...]
const MAX_TURNS = 12;

function getSessionId(req) {
  return (req.headers["x-session-id"] || req.body?.sessionId || "default").toString();
}

// ---- Web klasörü servis
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, "../../web");

app.use("/", express.static(webDir));

app.get("/health", (req, res) => res.json({ ok: true, port: PORT }));

app.post("/clear-memory", (req, res) => {
  const sessionId = getSessionId(req);
  chatMemory.delete(sessionId);
  res.json({ ok: true });
});

/* ===========================
   TBA helpers (KANIT ENJEKSİYONU)
   =========================== */

// .env'de bazen TBA_API_KEY oluyor; ikisini de kabul et
function getTbaKey() {
  return (
    process.env.TBA_KEY ||
    process.env.TBA_API_KEY ||
    process.env.TBA_AUTH_KEY ||
    process.env.TBA
  );
}

function extractTeamNumber(text) {
  // "7672", "frc7672", "#7672" gibi desenleri yakalar
  const s = String(text || "");
  const m1 = s.match(/\bfrc(\d{1,6})\b/i);
  if (m1) return Number(m1[1]);

  const m2 = s.match(/#?\b(\d{1,6})\b/); // kaba ama iş görür; 7672 vs.
  if (m2) return Number(m2[1]);

  return null;
}

async function fetchTbaTeam(teamNumber) {
  const key = getTbaKey();
  if (!key || !teamNumber) return null;

  const url = `https://www.thebluealliance.com/api/v3/team/frc${teamNumber}`;

  try {
    const r = await fetch(url, {
      headers: { "X-TBA-Auth-Key": key },
    });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

function buildTbaEvidenceMessage(teamData) {
  if (!teamData) {
    return {
      role: "system",
      content:
        `TBA_VERISI: Alınamadı veya mevcut değil.\n` +
        `KURAL: Eğer TBA_VERISI yoksa okul/şehir/kuruluş yılı gibi detayları ASLA uydurma. ` +
        `"Bu bilgi TBA'da mevcut değil" de.`,
    };
  }

  const school = teamData.school_name ?? null;
  const rookie = teamData.rookie_year ?? null;

  return {
    role: "system",
    content:
      `TBA_VERISI (KESIN KAYNAK - SADECE BU VERİYE DAYAN):\n` +
      `team_number: ${teamData.team_number}\n` +
      `nickname: ${teamData.nickname ?? "null"}\n` +
      `name: ${teamData.name ?? "null"}\n` +
      `school_name: ${school ?? "TBA'da belirtilmemiş"}\n` +
      `city: ${teamData.city ?? "TBA'da belirtilmemiş"}\n` +
      `state_prov: ${teamData.state_prov ?? "TBA'da belirtilmemiş"}\n` +
      `country: ${teamData.country ?? "TBA'da belirtilmemiş"}\n` +
      `rookie_year: ${rookie ?? "TBA'da belirtilmemiş"}\n\n` +
      `KURAL (SERT):\n` +
      `- Bu takım hakkında cevap verirken BU TBA_VERISI DIŞINA ASLA ÇIKMA.\n` +
      `- school_name boşsa: "Bu bilgi TBA'da mevcut değil" de. Okul ismi uydurma.\n` +
      `- rookie_year yoksa: yıl uydurma.\n`,
  };
}

/* =========================== */

app.post("/ask", async (req, res) => {
  try {
    const question = (req.body?.question ?? "").toString().trim();
    if (!question) return res.status(400).json({ answer: "Empty question" });

    const sessionId = getSessionId(req);
    if (!chatMemory.has(sessionId)) chatMemory.set(sessionId, []);
    const history = chatMemory.get(sessionId);

    // History trim
    const MAX_HISTORY = 8;
    const trimmedHistory = Array.isArray(history)
      ? history.slice(-MAX_HISTORY * 2)
      : [];

    const safeQuestion =
      typeof question === "string" && question.length > 6000
        ? question.slice(0, 6000)
        : question;

    // ---- TBA kanıtını çek (takım numarası soruda geçiyorsa)
    const teamNo = extractTeamNumber(question);
    const teamData = teamNo ? await fetchTbaTeam(teamNo) : null;

    const messages = [
      { role: "system", content: MAIN_SYS_PROMPT },
      // TBA kanıtı (varsa)
      ...(teamNo ? [buildTbaEvidenceMessage(teamData)] : []),
      ...trimmedHistory,
      { role: "user", content: safeQuestion },
    ];

    const completion = await client.chat.completions.create({
      model: "gpt-4o",
      messages,
      temperature: 0.2, 
      max_tokens: 800,
    });

    const answer =
      (completion.choices?.[0]?.message?.content ?? "").trim() ||
      "Anladım. Bunu biraz daha netleştirir misin?";

    // history update
    history.push({ role: "user", content: question });
    history.push({ role: "assistant", content: answer });

    // trim
    const maxMessages = MAX_TURNS * 2;
    if (history.length > maxMessages) {
      history.splice(0, history.length - maxMessages);
    }

    return res.json({ answer });
  } catch (err) {
    console.error(err);
    return res.status(500).json({
      answer: "Bir hata oluştu. Server loglarına bak.",
      error: "server_error",
      details: String(err?.message ?? err),
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server running: http://0.0.0.0:${PORT}`);
});

import { Router } from "express";
import { randomUUID } from "node:crypto";
import { normalizeLanguageCode } from "../utils/language.js";
import { basicTriage } from "../services/triage.js";
import { collections, getQdrantClient, useLocalMock } from "../services/qdrant.js";
import { embedText, EMBEDDING_SIZE } from "../utils/embedding.js";
import { SYSTEM_PROMPTS } from "../../vapi/prompts.js";
import { generateWithGroq } from "../services/groq.js";

export const vapiRouter = Router();
const sessionMemory = new Map();

// Wrap any promise with a timeout so Qdrant/Groq never hangs the webhook.
function withTimeout(promise, ms = 5000, fallback) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[timeout] operation exceeded ${ms}ms — using fallback`);
      resolve(fallback);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function oneLine(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function cleanMultiline(s) {
  return String(s || "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeSymptomText(input) {
  let text = String(input || "").trim();
  if (!text) return "";

  const typoMap = [
    [/\bheachache\b/gi, "headache"],
    [/\bheadace\b/gi, "headache"],
    [/\bstomack\b/gi, "stomach"],
    [/\bloose motion\b/gi, "loose motions"],
    [/\bfeaver\b/gi, "fever"],
    [/\bdiahrea\b/gi, "diarrhea"],
    [/\bdiarhea\b/gi, "diarrhea"],
  ];

  for (const [pattern, replacement] of typoMap) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/g, " ").trim();
}

function hasSymptomSignal(text) {
  const t = String(text || "").toLowerCase();
  if (!t) return false;
  const symptomSignals = [
    "pain",
    "fever",
    "headache",
    "diarrhea",
    "vomit",
    "nausea",
    "stomach",
    "cough",
    "cold",
    "breath",
    "chest",
    "weak",
    "bukhar",
    "ulti",
    "dard",
    "jvara",
    "kaichal",
    "novu",
    "vali",
    "saans",
  ];
  return symptomSignals.some((s) => t.includes(s));
}

function isLikelyFollowUpAnswer(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return false;
  if (hasSymptomSignal(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 8) return false;
  const followUpPhrases = [
    "yes",
    "no",
    "i dont",
    "i don't",
    "not yet",
    "dont have",
    "don't have",
    "none",
    "ok",
    "okay",
    "hmm",
    "since morning",
  ];
  return followUpPhrases.some((p) => t.includes(p));
}

function getSessionState(userId) {
  const key = userId || "anonymous_user";
  if (!sessionMemory.has(key)) {
    sessionMemory.set(key, { lastSymptomsText: "", turns: [] });
  }
  return sessionMemory.get(key);
}

function updateSessionState(userId, userText, assistantText, isFollowUp) {
  const state = getSessionState(userId);
  if (!isFollowUp || !state.lastSymptomsText) {
    state.lastSymptomsText = userText;
  } else {
    state.lastSymptomsText = `${state.lastSymptomsText}. Follow-up: ${userText}`;
  }
  state.turns.push({ user: userText, assistant: oneLine(assistantText).slice(0, 240) });
  if (state.turns.length > 6) state.turns = state.turns.slice(-6);
}

function fallbackReply({ transcript, triage, language }) {
  const levelLabel = {
    en: {
      emergency: "Emergency",
      visit_clinic: "Clinic visit needed",
      home_care: "Home care",
    },
    hi: {
      emergency: "इमरजेंसी",
      visit_clinic: "क्लिनिक विज़िट ज़रूरी",
      home_care: "घर पर देखभाल",
    },
    kn: {
      emergency: "ತುರ್ತು ಪರಿಸ್ಥಿತಿ",
      visit_clinic: "ಕ್ಲಿನಿಕ್‌ಗೆ ಭೇಟಿ ಅಗತ್ಯ",
      home_care: "ಮನೆಯಲ್ಲಿ ಆರೈಕೆ",
    },
    ta: {
      emergency: "அவசர நிலை",
      visit_clinic: "மருத்துவமனை செல்ல வேண்டும்",
      home_care: "வீட்டு பராமரிப்பு",
    },
  };

  const rationale = {
    en: {
      emergency: "Red-flag symptoms are present, so emergency care is needed now.",
      visit_clinic: "Symptoms suggest an in-person doctor evaluation is needed soon.",
      home_care: "Symptoms look mild right now, so home care and close monitoring are reasonable.",
    },
    hi: {
      emergency: "खतरे वाले लक्षण दिख रहे हैं, इसलिए तुरंत इमरजेंसी देखभाल लें।",
      visit_clinic: "लक्षणों के आधार पर डॉक्टर से क्लिनिक में जांच कराना ज़रूरी है।",
      home_care: "अभी लक्षण हल्के लग रहे हैं, इसलिए घर पर देखभाल और निगरानी ठीक है।",
    },
    kn: {
      emergency: "ಅಪಾಯ ಸೂಚಿಸುವ ಲಕ್ಷಣಗಳು ಕಾಣುತ್ತಿವೆ, ಆದ್ದರಿಂದ ತಕ್ಷಣ ತುರ್ತು ಚಿಕಿತ್ಸೆಗೆ ಹೋಗಿ.",
      visit_clinic: "ಲಕ್ಷಣಗಳನ್ನು ನೋಡಿ ವೈದ್ಯರನ್ನು ಕ್ಲಿನಿಕ್‌ನಲ್ಲಿ ಶೀಘ್ರ ಪರೀಕ್ಷಿಸುವುದು ಅಗತ್ಯ.",
      home_care: "ಈಗ ಲಕ್ಷಣಗಳು ಸೌಮ್ಯವಾಗಿವೆ, ಆದ್ದರಿಂದ ಮನೆಯಲ್ಲಿ ಆರೈಕೆ ಮತ್ತು ಗಮನಿಸುವುದು ಸರಿಯಾಗಿದೆ.",
    },
    ta: {
      emergency: "ஆபத்தான அறிகுறிகள் உள்ளதால் உடனடி அவசர சிகிச்சை தேவை.",
      visit_clinic: "இந்த அறிகுறிகளுக்கு மருத்துவரை நேரில் விரைவில் பார்க்க வேண்டும்.",
      home_care: "இப்போது அறிகுறிகள் லேசாக உள்ளதால் வீட்டு பராமரிப்பும் கண்காணிப்பும் போதுமானதாக இருக்கலாம்.",
    },
  };

  const safety = {
    en: "If breathing becomes difficult, chest pain starts, or symptoms worsen, seek emergency care immediately.",
    hi: "यदि सांस लेने में दिक्कत बढ़े, सीने में दर्द हो, या लक्षण बढ़ें, तो तुरंत इमरजेंसी में जाएं।",
    kn: "ಉಸಿರಾಟ ಕಷ್ಟವಾದರೆ, ಎದೆನೋವು ಶುರುವಾದರೆ, ಅಥವಾ ಲಕ್ಷಣಗಳು ಹೆಚ್ಚಾದರೆ ತಕ್ಷಣ ತುರ್ತು ಚಿಕಿತ್ಸೆಗೆ ಹೋಗಿ.",
    ta: "மூச்சுத்திணறல், நெஞ்சுவலி, அல்லது அறிகுறிகள் மோசமாவதால் உடனே அவசர சிகிச்சை பெறுங்கள்.",
  };

  const lang = ["en", "hi", "kn", "ta"].includes(language) ? language : "en";
  const quoted = transcript ? `"${transcript}"` : lang === "kn" ? "ನಿಮ್ಮ ಲಕ್ಷಣಗಳು" : lang === "hi" ? "आपके लक्षण" : lang === "ta" ? "உங்கள் அறிகுறிகள்" : "your symptoms";
  const level = levelLabel[lang][triage.level] || triage.level;
  const reason = rationale[lang][triage.level] || triage.rationale;

  const byLang = {
    hi: `स्थिति:\nआपके लक्षण ${quoted} के आधार पर प्रारंभिक ट्रायेज: ${level}।\n\nअब क्या करें:\n1) आराम करें और शरीर को हाइड्रेट रखें।\n2) हल्का, सुपाच्य भोजन लें और लक्षणों की निगरानी करें।\n3) यदि बुखार/दर्द है तो सुरक्षित OTC दवा लेबल के अनुसार लें।\n\nसावधानियां:\n${reason} ${safety.hi}`,
    kn: `ಸ್ಥಿತಿ:\nನಿಮ್ಮ ${quoted} ಲಕ್ಷಣಗಳ ಆಧಾರದ ಮೇಲೆ ಪ್ರಾಥಮಿಕ ಟ್ರಯೇಜ್: ${level}.\n\nಈಗ ಏನು ಮಾಡಬೇಕು:\n1) ವಿಶ್ರಾಂತಿ ತೆಗೆದುಕೊಳ್ಳಿ ಮತ್ತು ಸಾಕಷ್ಟು ದ್ರವ ಸೇವಿಸಿ.\n2) ಲಘು ಆಹಾರ ಸೇವಿಸಿ ಮತ್ತು ಲಕ್ಷಣಗಳನ್ನು ಗಮನಿಸಿ.\n3) ಜ್ವರ/ನೋವಿಗೆ OTC ಔಷಧಿಯನ್ನು ಲೇಬಲ್ ಸೂಚನೆಯಂತೆ ಮಾತ್ರ ತೆಗೆದುಕೊಳ್ಳಿ.\n\nಎಚ್ಚರಿಕೆ:\n${reason} ${safety.kn}`,
    ta: `நிலைமை:\nஉங்கள் ${quoted} அறிகுறிகளின் அடிப்படையில் ஆரம்ப டிரயாஜ்: ${level}.\n\nஇப்போது செய்யவேண்டியது:\n1) ஓய்வு எடுத்து போதுமான தண்ணீர் குடிக்கவும்.\n2) லேசான உணவு எடுத்துக் கொண்டு அறிகுறிகளை கவனிக்கவும்.\n3) காய்ச்சல்/வலிக்கு OTC மருந்தை லேபிள் வழிகாட்டுதலின்படி மட்டும் எடுத்துக்கொள்ளவும்.\n\nஎச்சரிக்கை:\n${reason} ${safety.ta}`,
    en: `Assessment:\nBased on ${quoted}, preliminary triage is: ${level}.\n\nWhat To Do Now:\n1) Rest and drink plenty of fluids.\n2) Eat light meals and monitor symptoms through the day.\n3) Use OTC fever/pain medicine only as per label directions.\n\nPrecautions:\n${reason} ${safety.en}`,
  };

  return cleanMultiline(byLang[language] || byLang.en);
}

async function retrieveContext(queryText) {
  try {
    const client = getQdrantClient();
    const { kb } = collections();

    const vector = embedText(queryText, EMBEDDING_SIZE);
    const res = await withTimeout(
      client.search(kb, { vector, limit: 3, with_payload: true }),
      5000,
      []
    );

    return (res || [])
      .map((p) => p?.payload)
      .filter(Boolean)
      .slice(0, 3);
  } catch (err) {
    const msg = oneLine(err?.message || String(err));
    // If cloud collections are missing (404), auto-switch to local mock permanently.
    if (err?.status === 404 || msg.includes("Not Found")) {
      useLocalMock();
    }
    console.warn("Qdrant context search skipped:", msg);
    return [];
  }
}

async function retrieveMemory(userId) {
  if (!userId) return [];
  try {
    const client = getQdrantClient();
    const { memory } = collections();

    const res = await withTimeout(
      client.scroll(memory, {
        filter: { must: [{ key: "userId", match: { value: userId } }] },
        limit: 5,
        with_payload: true,
      }),
      5000,
      { points: [] }
    );

    return (res?.points || [])
      .map((p) => p?.payload)
      .filter(Boolean)
      .sort((a, b) => new Date(a?.timestamp || 0) - new Date(b?.timestamp || 0));
  } catch (err) {
    console.warn("Qdrant memory lookup skipped:", oneLine(err?.message || String(err)));
    return [];
  }
}

async function saveMemory(userId, transcript, reply, triageLevel) {
  if (!userId) return;
  const client = getQdrantClient();
  const { memory } = collections();
  
  const textToEmbed = `User: ${transcript}\nAgent: ${reply}`;
  const point = {
    id: randomUUID(),
    vector: embedText(textToEmbed, EMBEDDING_SIZE),
    payload: {
      userId,
      transcript,
      reply,
      triageLevel,
      timestamp: new Date().toISOString(),
    },
  };

  await withTimeout(client.upsert(memory, { points: [point] }), 5000, null);
}

async function craftAssistantReply({ language, transcript, context, pastMemory, triage, recentTurns = [], isFollowUp = false }) {
  const system = SYSTEM_PROMPTS[language] || SYSTEM_PROMPTS.en;

  const contextText =
    context.length === 0
      ? "No retrieved knowledge available."
      : context
          .map((c, i) => {
            const title = c.title ? `Title: ${c.title}` : "Title: (unknown)";
            const text = c.text ? `Text: ${c.text}` : "Text: (none)";
            return `(${i + 1}) ${title}. ${text}`;
          })
          .join("\n");

  const memoryText = 
    pastMemory.length === 0
      ? "New user, no history."
      : pastMemory
          .slice(-3) // Just use last 3
          .map((m, i) => `Past Interaction ${i+1}: User said "${m.transcript}", Agent said "${m.reply}". Past triage: ${m.triageLevel}`)
          .join("\n");

  const recentTurnsText =
    recentTurns.length === 0
      ? "No live session turns."
      : recentTurns
          .map((t, i) => `Turn ${i + 1}: User="${t.user}" | Agent="${t.assistant}"`)
          .join("\n");

  const user = `User symptoms (verbatim): ${transcript || "(empty)"}\n\nRetrieved Medical Context:\n${contextText}\n\nPast Patient History (Memory):\n${memoryText}\n\nTriage level (preliminary): ${triage.level}\nRationale: ${triage.rationale}\n\nTask: Respond in the user's language (${language}) with practical medical guidance.
Rules you MUST follow:
1) Do NOT reply with only a question.
1.1) Maintain continuity with recent turns. Do NOT reset to generic "no symptoms" advice when the user gives a short follow-up answer.
1.2) If user text appears to be a typo (for example "heachache"), interpret intent and continue safely.
2) Use this exact structure with line breaks and spacing:
   Assessment:
   <1-2 lines>

   What To Do Now:
   1) <step>
   2) <step>
   3) <step>

   Precautions:
   <red flags + when to seek urgent care>
3) Then optionally ask at most 1 short follow-up question to refine advice.
4) Keep tone supportive, concise, and safety-first.
5) Never claim a confirmed diagnosis.
6) If the user answered a previous question, explicitly connect your advice to the ongoing case.

Live Session Turns:
${recentTurnsText}

Follow-up turn: ${isFollowUp ? "yes" : "no"}`;

  try {
    if (process.env.GROQ_API_KEY) {
      const result = await withTimeout(
        generateWithGroq({ system, user }),
        10000,
        null
      );
      if (result?.text) return cleanMultiline(result.text);
      console.warn("Groq timed out or returned empty — using fallback");
    }
  } catch (err) {
    console.warn("Groq generation failed:", oneLine(err?.message || String(err)));
  }

  return fallbackReply({ transcript, triage, language });
}

// Vapi webhook handler (supports tool-calls response shape + simple JSON fallback).
vapiRouter.post("/webhook", async (req, res) => {
  const body = req.body || {};

  try {
    const language = normalizeLanguageCode(
      body.language || body.lang || body.locale || body?.message?.language || "en",
    );

    const rawTranscript =
      body.transcript ||
      body.userTranscript ||
      body.text ||
      body?.message?.text ||
      body?.message?.transcript ||
      "";
      
    // Use a provided userId, or the caller's phone number as userId
    const userId = body.userId || body?.message?.call?.customer?.number || "anonymous_user";
    const session = getSessionState(userId);
    const normalizedTranscript = normalizeSymptomText(rawTranscript);
    const isFollowUp = isLikelyFollowUpAnswer(normalizedTranscript) && Boolean(session.lastSymptomsText);
    const transcript = isFollowUp
      ? `${session.lastSymptomsText}\nFollow-up answer: ${normalizedTranscript}`
      : normalizedTranscript;

    const triage = basicTriage({ symptomsText: transcript });
    const context = await retrieveContext(transcript);
    const pastMemory = await retrieveMemory(userId);
    
    const reply = await craftAssistantReply({
      language,
      transcript,
      context,
      pastMemory,
      triage,
      recentTurns: session.turns,
      isFollowUp,
    });
    
    // Save interaction to memory asynchronously 
    saveMemory(userId, normalizedTranscript, reply, triage.level).catch(err => console.error("Memory save error:", err));
    updateSessionState(userId, normalizedTranscript, reply, isFollowUp);

    // If this is a Vapi "tool-calls" request, respond in the required results[] format.
    const toolCalls =
      body?.message?.toolCalls ||
      body?.toolCalls ||
      body?.message?.tool_calls ||
      [];

    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      const results = toolCalls
        .map((tc) => tc?.id || tc?.toolCallId)
        .filter(Boolean)
        .map((toolCallId) => ({
          toolCallId,
          result: reply,
        }));

      return res.status(200).json({ results });
    }

    // Fallback: helpful JSON for local testing
    return res.json({
      ok: true,
      language,
      triage,
      context,
      pastMemory,
      reply,
    });
  } catch (err) {
    console.error("/vapi/webhook error:", err);
    // Vapi expects 200 even on errors for some message types; keep response safe.
    return res.status(200).json({
      ok: false,
      error: oneLine(err?.message || String(err)),
    });
  }
});

// Tool call endpoint — called by Vapi when GPT decides to use checkSymptomTriage tool
vapiRouter.post("/tool", async (req, res) => {
  const body = req.body || {};

  try {
    const toolCall = body?.message?.toolCalls?.[0] || body?.toolCalls?.[0];
    const rawArgs = toolCall?.function?.arguments || "{}";
    const args = typeof rawArgs === "string" ? JSON.parse(rawArgs) : rawArgs;

    const symptoms = args.symptoms || body.symptoms || "";
    const langHint = args.language || body.language || "en";
    const userId = body?.message?.call?.customer?.number || "demo_user";
    const language = normalizeLanguageCode(langHint);

    const session = getSessionState(userId);
    const normalizedSymptoms = normalizeSymptomText(symptoms);
    const isFollowUp = isLikelyFollowUpAnswer(normalizedSymptoms) && Boolean(session.lastSymptomsText);
    const effectiveSymptoms = isFollowUp
      ? `${session.lastSymptomsText}\nFollow-up answer: ${normalizedSymptoms}`
      : normalizedSymptoms;

    const triage = basicTriage({ symptomsText: effectiveSymptoms });
    const context = await retrieveContext(effectiveSymptoms);
    const pastMemory = await retrieveMemory(userId);

    const reply = await craftAssistantReply({
      language,
      transcript: effectiveSymptoms,
      context,
      pastMemory,
      triage,
      recentTurns: session.turns,
      isFollowUp,
    });

    // Save to memory asynchronously
    saveMemory(userId, normalizedSymptoms, reply, triage.level).catch(err =>
      console.error("Memory save error:", err)
    );
    updateSessionState(userId, normalizedSymptoms, reply, isFollowUp);

    const toolCallId = toolCall?.id || toolCall?.toolCallId || "unknown";
    return res.json({
      results: [{ toolCallId, result: reply }]
    });

  } catch (err) {
    return res.status(200).json({
      results: [{ toolCallId: "unknown", result: "I'm sorry, I'm having trouble right now. Please describe your symptoms again." }]
    });
  }
});

import { Router } from "express";
import { randomUUID } from "node:crypto";
import { normalizeLanguageCode } from "../utils/language.js";
import { basicTriage } from "../services/triage.js";
import { collections, getQdrantClient } from "../services/qdrant.js";
import { embedText, EMBEDDING_SIZE } from "../utils/embedding.js";
import { SYSTEM_PROMPTS } from "../../vapi/prompts.js";
import { generateText } from "../services/claude.js";

export const vapiRouter = Router();

function oneLine(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

async function retrieveContext(queryText) {
  const client = getQdrantClient();
  const { kb } = collections();

  const vector = embedText(queryText, EMBEDDING_SIZE);
  const res = await client.search(kb, {
    vector,
    limit: 3,
    with_payload: true,
  });

  return (res || [])
    .map((p) => p?.payload)
    .filter(Boolean)
    .slice(0, 3);
}

async function retrieveMemory(userId) {
  if (!userId) return [];
  const client = getQdrantClient();
  const { memory } = collections();

  // Search by exact match filter on userId, return recent interactions
  const res = await client.scroll(memory, {
    filter: {
      must: [{ key: "userId", match: { value: userId } }],
    },
    limit: 5,
    with_payload: true,
  });

  return (res?.points || []).map((p) => p?.payload).filter(Boolean);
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

  await client.upsert(memory, { points: [point] });
}

async function craftAssistantReply({ language, transcript, context, pastMemory, triage }) {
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

  const user = `User symptoms (verbatim): ${transcript || "(empty)"}\n\nRetrieved Medical Context:\n${contextText}\n\nPast Patient History (Memory):\n${memoryText}\n\nTriage level (preliminary): ${triage.level}\nRationale: ${triage.rationale}\n\nTask: Respond in the user's language (${language}). Keep it short, safety-first, and ask 1 follow-up question if needed. Reference their past history if relevant to show continuity of care.`;

  // If Claude key isn't set, return a deterministic fallback reply
  if (!process.env.ANTHROPIC_API_KEY) {
    return oneLine(
      `I understood: "${transcript}". Preliminary triage: ${triage.level}. ${triage.rationale} If symptoms worsen or you have trouble breathing/chest pain, seek emergency care.`
    );
  }

  const { text } = await generateText({
    system,
    messages: [{ role: "user", content: user }],
  });

  return oneLine(text);
}

// Vapi webhook handler (supports tool-calls response shape + simple JSON fallback).
vapiRouter.post("/webhook", async (req, res) => {
  const body = req.body || {};

  try {
    const language = normalizeLanguageCode(
      body.language || body.lang || body.locale || body?.message?.language || "en",
    );

    const transcript =
      body.transcript ||
      body.userTranscript ||
      body.text ||
      body?.message?.text ||
      body?.message?.transcript ||
      "";
      
    // Use a provided userId, or the caller's phone number as userId
    const userId = body.userId || body?.message?.call?.customer?.number || "anonymous_user";

    const triage = basicTriage({ symptomsText: transcript });
    const context = await retrieveContext(transcript);
    const pastMemory = await retrieveMemory(userId);
    
    const reply = await craftAssistantReply({
      language,
      transcript,
      context,
      pastMemory,
      triage,
    });
    
    // Save interaction to memory asynchronously 
    saveMemory(userId, transcript, reply, triage.level).catch(err => console.error("Memory save error:", err));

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

    const triage = basicTriage({ symptomsText: symptoms });
    const context = await retrieveContext(symptoms);
    const pastMemory = await retrieveMemory(userId);

    const reply = await craftAssistantReply({
      language,
      transcript: symptoms,
      context,
      pastMemory,
      triage,
    });

    // Save to memory asynchronously
    saveMemory(userId, symptoms, reply, triage.level).catch(err =>
      console.error("Memory save error:", err)
    );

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

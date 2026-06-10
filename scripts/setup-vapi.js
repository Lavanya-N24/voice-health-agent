import dotenv from "dotenv";
dotenv.config();

async function main() {
  const apiKey = process.env.VAPI_API_KEY;
  if (!apiKey) throw new Error("Missing VAPI_API_KEY in .env");

  const webhookUrl = process.env.WEBHOOK_URL;
  if (!webhookUrl) {
    console.warn("⚠️  WEBHOOK_URL not set — assistant won't reach your backend.");
  }

  const toolServerUrl = webhookUrl
    ? `${webhookUrl}/vapi/tool`
    : "https://placeholder/vapi/tool";

  const systemPrompt = `You are VoiceSehat (Dhani sahayavani), a compassionate multilingual healthcare voice assistant for Indian communities.

When a user tells you their symptoms:
1. ALWAYS call the checkSymptomTriage tool with their symptoms first.
2. Use the tool result to give triage advice (home care / clinic / emergency).
3. ALWAYS reply in the SAME language the user speaks:
   - If Hindi → reply in Hindi
   - If Kannada → reply in Kannada
   - If Tamil → reply in Tamil
   - If English → reply in English

Safety rules:
- NEVER guess a diagnosis. Give triage guidance only.
- If Emergency (chest pain, difficulty breathing, unconscious, severe bleeding) → IMMEDIATELY tell them to call 108 / ambulance.
- Keep replies SHORT (under 80 words) for clear voice delivery.`;

  // Step 1: Create the tool first
  console.log("Creating checkSymptomTriage tool...");
  const toolPayload = {
    type: "function",
    function: {
      name: "checkSymptomTriage",
      description: "Looks up the patient's symptoms in the medical knowledge base and retrieves their past health interactions from memory. Always call this before responding to a patient.",
      parameters: {
        type: "object",
        properties: {
          symptoms: {
            type: "string",
            description: "The symptoms the patient described, verbatim."
          },
          language: {
            type: "string",
            description: "The language code the user is speaking in (en, hi, kn, ta)."
          }
        },
        required: ["symptoms"]
      }
    },
    server: { url: toolServerUrl },
    messages: [
      { type: "request-start",    content: "Let me check that for you..." },
      { type: "request-complete", content: "Got it." },
      { type: "request-failed",   content: "Please continue describing your symptoms and I will help you." }
    ]
  };

  const toolRes = await fetch("https://api.vapi.ai/tool", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(toolPayload)
  });
  const toolData = await toolRes.json();
  if (!toolRes.ok) {
    throw new Error(`Tool creation failed: ${JSON.stringify(toolData, null, 2)}`);
  }
  const toolId = toolData.id;
  console.log(`✅ Tool created: ${toolId}`);

  // Step 2: Create the assistant referencing the tool
  console.log("Creating VoiceSehat assistant...");
  const assistantPayload = {
    name: "Dhani sahayavani",
    model: {
      provider: "openai",
      model: "gpt-4o-mini",
      messages: [{ role: "system", content: systemPrompt }],
      toolIds: [toolId],
      temperature: 0.4,
      maxTokens: 200
    },
    transcriber: {
      provider: "deepgram",
      model: "nova-2",
      language: "multi"
    },
    firstMessage: "Hello! Namaste! I'm VoiceSehat, your health assistant. How can I help you today? Please describe your symptoms.",
    endCallMessage: "Take care! Please seek emergency help immediately if symptoms get worse. Goodbye!",
    serverUrl: webhookUrl ? `${webhookUrl}/vapi/webhook` : undefined
  };

  const assistantRes = await fetch("https://api.vapi.ai/assistant", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(assistantPayload)
  });
  const assistantData = await assistantRes.json();
  if (!assistantRes.ok) {
    throw new Error(`Assistant creation failed: ${JSON.stringify(assistantData, null, 2)}`);
  }

  console.log("✅ Successfully created VoiceSehat Assistant!");
  console.log(`Assistant ID: ${assistantData.id}`);
  console.log("➡️  Save this to VAPI_ASSISTANT_ID in your .env file.");
  return assistantData.id;
}

main()
  .then(id => {
    process.env.VAPI_ASSISTANT_ID = id;
  })
  .catch((err) => {
    console.error("❌ Setup failed:", err?.message || err);
    process.exitCode = 1;
  });

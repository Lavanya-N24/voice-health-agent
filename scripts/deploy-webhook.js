import localtunnel from "localtunnel";
import dotenv from "dotenv";

dotenv.config();

const HEADERS = {
  "Authorization": `Bearer ${process.env.VAPI_API_KEY}`,
  "Content-Type": "application/json"
};

async function updateAssistant(assistantId, webhookUrl) {
  const res = await fetch(`https://api.vapi.ai/assistant/${assistantId}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ serverUrl: `${webhookUrl}/vapi/webhook` })
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(`Assistant update failed: ${JSON.stringify(err)}`);
  }
  console.log(`✅ Assistant serverUrl updated → ${webhookUrl}/vapi/webhook`);
}

async function updateToolUrl(assistantId, webhookUrl) {
  // Get the assistant to find its tool IDs
  const aRes = await fetch(`https://api.vapi.ai/assistant/${assistantId}`, { headers: HEADERS });
  const assistant = await aRes.json();
  const toolIds = assistant?.model?.toolIds || [];

  if (toolIds.length === 0) {
    console.warn("⚠️  No tools found on assistant — skipping tool URL update.");
    return;
  }

  for (const toolId of toolIds) {
    const res = await fetch(`https://api.vapi.ai/tool/${toolId}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ server: { url: `${webhookUrl}/vapi/tool` } })
    });
    if (res.ok) {
      console.log(`✅ Tool ${toolId} server URL updated → ${webhookUrl}/vapi/tool`);
    } else {
      const err = await res.json();
      console.error(`❌ Failed to update tool ${toolId}:`, err);
    }
  }
}

(async () => {
  const port = process.env.PORT || 3000;
  const assistantId = process.env.VAPI_ASSISTANT_ID;
  const apiKey = process.env.VAPI_API_KEY;

  if (!assistantId || !apiKey) {
    console.error("❌ VAPI_ASSISTANT_ID or VAPI_API_KEY not set in .env");
    process.exit(1);
  }

  console.log(`\nStarting LocalTunnel on port ${port}...`);

  let tunnel;
  try {
    tunnel = await localtunnel({ port: Number(port) });
  } catch (err) {
    console.error("❌ LocalTunnel failed to start:", err.message);
    process.exit(1);
  }

  const webhookUrl = tunnel.url;
  console.log(`\n🌍 Public URL: ${webhookUrl}`);
  console.log(`   Webhook:     ${webhookUrl}/vapi/webhook`);
  console.log(`   Tool:        ${webhookUrl}/vapi/tool\n`);

  try {
    await updateAssistant(assistantId, webhookUrl);
    await updateToolUrl(assistantId, webhookUrl);
    console.log("\n🎉 Vapi assistant + tool URLs updated. Voice calls will now reach your local server.\n");
  } catch (err) {
    console.error("❌ Failed to update Vapi:", err.message);
  }

  tunnel.on("close", () => {
    console.log("\n⚠️  Tunnel closed. Re-run: node scripts/deploy-webhook.js");
  });

  tunnel.on("error", (err) => {
    console.error("Tunnel error:", err.message);
  });

  // Keep the process alive
  console.log("✅ Tunnel is live. Keep this terminal open during your demo.\n   Press Ctrl+C to stop.\n");
})();

import Anthropic from "@anthropic-ai/sdk";

function requireEnv(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

export function getAnthropicClient() {
  const apiKey = requireEnv("ANTHROPIC_API_KEY");
  return new Anthropic({ apiKey });
}

export async function generateText({ system, messages, model }) {
  const anthropic = getAnthropicClient();
  const m = model || process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-latest";

  const resp = await anthropic.messages.create({
    model: m,
    max_tokens: 500,
    system,
    messages,
  });

  const text = resp.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");

  return { text, raw: resp };
}


import { Router } from "express";

export const healthRouter = Router();

function ok(flag) {
  return flag ? "✅ configured" : "❌ missing";
}

healthRouter.get("/", (_req, res) => {
  const hasVapi = Boolean(process.env.VAPI_API_KEY || process.env.VAPI_PUBLIC_KEY) &&
    Boolean(process.env.VAPI_ASSISTANT_ID);
  const hasQdrant = Boolean(process.env.QDRANT_URL) && Boolean(process.env.QDRANT_API_KEY);
  const hasGroq = Boolean(process.env.GROQ_API_KEY);

  res.json({
    ok: true,
    ts: new Date().toISOString(),
    environment: {
      vapi: ok(hasVapi),
      qdrant: ok(hasQdrant),
      groq: ok(hasGroq),
    },
  });
});


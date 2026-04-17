import express from "express";
import cors from "cors";
import morgan from "morgan";
import dotenv from "dotenv";

import { healthRouter } from "./routes/health.js";
import { vapiRouter } from "./routes/vapi.js";

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(morgan("dev"));

app.use("/health", healthRouter);
app.use("/vapi", vapiRouter);

// Frontend dashboard (optional)
app.use(express.static("frontend"));

app.get("/api", (_req, res) => {
  res.json({
    name: "voice-health-agent",
    status: "ok",
    routes: ["/health", "/vapi"],
  });
});

function start(port) {
  const server = app.listen(port, () => {
    // Keep log minimal; avoids leaking env config
    console.log(`VoiceSehat backend listening on http://localhost:${port}`);
  });

  server.on("error", (err) => {
    const code = err?.code;
    const isDev = (process.env.NODE_ENV || "development") === "development";

    if (code === "EADDRINUSE" && isDev) {
      const nextPort = Number(port) + 1;
      console.warn(`Port ${port} in use, retrying on ${nextPort}...`);
      start(nextPort);
      return;
    }

    throw err;
  });
}

start(Number(process.env.PORT || 3000));


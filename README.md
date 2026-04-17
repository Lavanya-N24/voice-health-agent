# VoiceSehat — Multilingual Healthcare Voice Agent

Scaffolded project structure for a voice-first healthcare assistant (Vapi + Qdrant + Claude).

## Quickstart

```bash
npm install
cp .env.example .env
npm run dev
```

Backend:
- `GET /health`
- `POST /vapi/webhook`
- `GET /api`

## Qdrant (optional for now)

```bash
npm run qdrant:setup
npm run qdrant:seed
```


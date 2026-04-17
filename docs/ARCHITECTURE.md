# VoiceSehat Architecture (Scaffold)

**Flow**

1. Vapi receives a phone call and streams speech-to-text (STT)
2. Vapi sends webhook events to `POST /vapi/webhook`
3. Backend performs:
   - language normalization
   - retrieval from Qdrant knowledge base + user memory (to be implemented)
   - triage (basic scaffolding exists)
   - response generation via Claude (wired as a service; not yet used in route)
4. Backend returns structured response payload to Vapi

This file is intentionally minimal for initial scaffolding.


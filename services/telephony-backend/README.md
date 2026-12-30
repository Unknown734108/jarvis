# ASTRA Phase 4 — Secure Telephony Backend (India-First)

Zero-dependency Node.js 22+ backend isolating all telephony credentials server-side.

## Selected Provider: Exotel (AgentStream / Voicebot Applet)
- Domestic Indian outbound calling (`+91`) with Indian virtual Caller ID (`CallType: "trans"`).
- Bidirectional WebSocket audio streaming (PCM linear16, 16 kHz recommended).
- Consent-first: `Record=false` by default; no transcripts or recordings stored unless explicitly opted in.
- Requires **Exotel business KYC**, **TRAI/DLT registration** for transactional calling, an **active AppEngine Voicebot Flow**, and hosting on **India infrastructure (`ap-south-1`)**.

## Quickstart
```bash
cp .env.example .env
# Populate secrets securely in your server environment
npm start
npm test
```

## Security Invariants
- Bearer auth (`timingSafeEqual`) on all `/v1/*` client endpoints.
- HMAC-SHA256 webhook signature verification + ±300s timestamp window + nonce replay cache.
- E.164 validation & phone masking in all stored records and API responses.
- No silent third-party calls without `thirdPartyApproved: true`.
- Emergency `POST /v1/emergency/stop` halts all active and scheduled calls independently of any AI model.

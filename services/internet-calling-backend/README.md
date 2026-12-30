# ASTRA Phase 5 — Internet-Only AI Calling Backend (LiveKit + FCM)

Primary calling system for ASTRA. Works strictly over **Wi-Fi or mobile data** — **no SIM card, cellular voice signal, or Exotel required**.

Optional legacy Exotel PSTN calling remains isolated in `services/telephony-backend/`.

## Open-Source & Cost Breakdown (Verified Dec 2026)
- **LiveKit Server + Agents (Self-hosted):** Apache-2.0, $0 license fee (pay only VPS/bandwidth).
- **LiveKit Cloud Build plan:** **Free** — 1,000 agent session min/month + $2.50 inference credits.
- **Firebase Cloud Messaging (FCM):** **$0 / free unlimited push** (Spark & Blaze plans).
- **Backend HTTP server:** Zero-dependency Node.js 22+.

## Required Server-Side Env Vars (NEVER put in APK or Git)
- `ASTRA_ICALL_BACKEND_TOKEN` — master backend Bearer secret
- `ASTRA_DEVICE_TOKEN_SECRET` — HMAC secret for short-lived device tokens
- `LIVEKIT_URL` — e.g. `wss://<project>.livekit.cloud` or self-hosted `wss://...`
- `LIVEKIT_API_KEY`
- `LIVEKIT_API_SECRET`
- `FCM_PROJECT_ID`
- `FCM_ACCESS_TOKEN` — OAuth2 access token from Firebase service account

## Run & Test
```bash
npm start
npm test
```

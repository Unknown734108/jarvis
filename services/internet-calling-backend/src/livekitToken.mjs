/**
 * ASTRA Phase 5 — Standard LiveKit AccessToken (HS256 JWT) Generator & Verifier.
 *
 * Compatible with BOTH:
 *   - LiveKit Cloud Build plan (free: 1,000 agent session min/mo)
 *   - Self-hosted LiveKit Server (Apache-2.0, zero license fee)
 *
 * Strictly short-lived (default 300s) and room-scoped (no wildcard room access).
 * Zero external npm dependencies (uses Node.js built-in node:crypto).
 */

import crypto from "node:crypto";

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function unbase64url(str) {
  return Buffer.from(str, "base64url").toString("utf8");
}

export function readLiveKitConfig(env = process.env) {
  const url = String(env.LIVEKIT_URL ?? "").trim();
  const apiKey = String(env.LIVEKIT_API_KEY ?? "").trim();
  const apiSecret = String(env.LIVEKIT_API_SECRET ?? "").trim();
  const missing = [];
  if (!url) missing.push("LIVEKIT_URL");
  if (!apiKey) missing.push("LIVEKIT_API_KEY");
  if (!apiSecret) missing.push("LIVEKIT_API_SECRET");
  return {
    configured: missing.length === 0,
    missing,
    url,
    apiKey,
    apiSecret,
  };
}

export function mintLiveKitToken({
  apiKey,
  apiSecret,
  identity,
  roomName,
  name = "",
  ttlSec = 300,
  canPublish = true,
  canSubscribe = true,
  canPublishData = true,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!apiKey || !apiSecret) {
    throw Object.assign(new Error("LiveKit credentials are not configured."), { code: "livekit_not_configured" });
  }
  if (!identity || !roomName) {
    throw Object.assign(new Error("identity and roomName are required."), { code: "invalid_grant" });
  }
  const safeTtl = Math.min(Math.max(30, ttlSec), 900);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: apiKey,
      sub: identity,
      name: name || identity,
      nbf: nowSec - 5,
      iat: nowSec,
      exp: nowSec + safeTtl,
      jti: crypto.randomBytes(12).toString("base64url"),
      video: {
        roomJoin: true,
        room: roomName,
        canPublish: Boolean(canPublish),
        canSubscribe: Boolean(canSubscribe),
        canPublishData: Boolean(canPublishData),
      },
    }),
  );
  const sig = crypto.createHmac("sha256", apiSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

export function verifyLiveKitToken(token, apiSecret, expectedRoom = null, nowSec = Math.floor(Date.now() / 1000)) {
  if (!apiSecret) return { ok: false, reason: "livekit_not_configured" };
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed_token" };
  const [header, payload, sig] = parts;
  const expectedSig = crypto.createHmac("sha256", apiSecret).update(`${header}.${payload}`).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "invalid_signature" };
  }
  let claims;
  try {
    claims = JSON.parse(unbase64url(payload));
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }
  if (typeof claims.exp !== "number" || nowSec >= claims.exp) {
    return { ok: false, reason: "token_expired" };
  }
  if (typeof claims.nbf === "number" && nowSec < claims.nbf) {
    return { ok: false, reason: "token_not_yet_valid" };
  }
  if (expectedRoom && claims?.video?.room !== expectedRoom) {
    return { ok: false, reason: "room_mismatch" };
  }
  return { ok: true, claims };
}

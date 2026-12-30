/**
 * ASTRA Phase 5 — Security Helpers (Device Tokens, Rate Limiting, Redaction).
 */

import crypto from "node:crypto";

const SECRET_RE = [
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bgsk_[0-9A-Za-z]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bsk[-_][0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\b(Bearer\s+)[0-9A-Za-z._-]{12,}\b/gi, "$1[REDACTED_TOKEN]"],
];

export function redactText(s) {
  let out = String(s ?? "");
  for (const [re, r] of SECRET_RE) out = out.replace(re, r);
  return out;
}

export function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
}

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ""), "utf8");
  const bb = Buffer.from(String(b ?? ""), "utf8");
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function verifyBearer(header, expected) {
  if (!expected) return { ok: false, reason: "server_token_not_configured" };
  const raw = String(header ?? "");
  if (!raw.startsWith("Bearer ")) return { ok: false, reason: "missing_bearer" };
  return safeEqual(raw.slice(7).trim(), expected)
    ? { ok: true }
    : { ok: false, reason: "invalid_bearer" };
}

export function mintDeviceToken(deviceId, secret, ttlSec = 86_400, nowSec = Math.floor(Date.now() / 1000)) {
  const body = Buffer.from(JSON.stringify({ sub: deviceId, exp: nowSec + ttlSec, typ: "astra_device" })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyDeviceToken(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret) return { ok: false, reason: "device_secret_not_configured" };
  const parts = String(token ?? "").split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed_device_token" };
  const [body, sig] = parts;
  const expSig = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  if (!safeEqual(sig, expSig)) return { ok: false, reason: "invalid_device_signature" };
  try {
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (claims.typ !== "astra_device" || typeof claims.exp !== "number" || nowSec >= claims.exp) {
      return { ok: false, reason: "device_token_expired" };
    }
    return { ok: true, deviceId: String(claims.sub) };
  } catch {
    return { ok: false, reason: "invalid_device_payload" };
  }
}

export class SlidingRateLimiter {
  constructor(maxRequests = 30, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  allow(key, nowMs = Date.now()) {
    const list = (this.hits.get(key) ?? []).filter((t) => nowMs - t < this.windowMs);
    if (list.length >= this.maxRequests) return false;
    list.push(nowMs);
    this.hits.set(key, list);
    return true;
  }
}

/**
 * ASTRA Phase 4 — Backend Security Helpers.
 * Timing-safe Bearer auth, HMAC-SHA256 webhook signature verification,
 * replay window + nonce deduplication, E.164 phone masking, and secret redaction.
 */

import crypto from "node:crypto";

const SECRET_PATTERNS = [
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bgsk_[0-9A-Za-z]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bsk[-_][0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\b(Bearer\s+)[0-9A-Za-z._-]{12,}\b/gi, "$1[REDACTED_TOKEN]"],
  [/\b((?:api[_-]?key|token|secret|password|otp|pin)\s*[:=]\s*)["']?[^\s"',;]{4,}["']?/gi, "$1[REDACTED]"],
];

export function redactSecrets(input) {
  let out = String(input ?? "");
  for (const [re, rep] of SECRET_PATTERNS) {
    out = out.replace(re, rep);
  }
  return out;
}

export function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyBearerAuth(authHeader, expectedToken) {
  if (!expectedToken) return { ok: false, reason: "backend_token_not_configured" };
  const raw = String(authHeader ?? "");
  if (!raw.startsWith("Bearer ")) return { ok: false, reason: "missing_bearer_token" };
  const token = raw.slice(7).trim();
  return safeEqualString(token, expectedToken)
    ? { ok: true }
    : { ok: false, reason: "invalid_bearer_token" };
}

export function signWebhookPayload(rawBody, secret, timestampSec) {
  const msg = `${timestampSec}.${rawBody}`;
  return crypto.createHmac("sha256", secret).update(msg).digest("hex");
}

export function verifyWebhookRequest({
  rawBody,
  signatureHex,
  timestampHeader,
  nonceHeader,
  secret,
  seenNonces,
  nowSec = Math.floor(Date.now() / 1000),
  maxSkewSec = 300,
}) {
  if (!secret) return { ok: false, reason: "webhook_secret_not_configured" };
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > maxSkewSec) {
    return { ok: false, reason: "timestamp_outside_window" };
  }
  const nonce = String(nonceHeader ?? "").trim();
  if (nonce && seenNonces.has(nonce)) {
    return { ok: false, reason: "replayed_nonce" };
  }
  const expected = signWebhookPayload(rawBody, secret, ts);
  if (!safeEqualString(String(signatureHex ?? "").trim().toLowerCase(), expected.toLowerCase())) {
    return { ok: false, reason: "invalid_signature" };
  }
  if (nonce) {
    seenNonces.set(nonce, nowSec);
    // Prune expired nonces.
    for (const [k, t] of seenNonces.entries()) {
      if (nowSec - t > maxSkewSec * 2) seenNonces.delete(k);
    }
  }
  return { ok: true };
}

export function generateSessionId(prefix = "call") {
  return `${prefix}_${crypto.randomBytes(16).toString("base64url")}`;
}

export function isValidE164(phone) {
  return /^\+[1-9]\d{7,14}$/.test(String(phone ?? "").trim());
}

export function maskPhoneNumber(phone) {
  const clean = String(phone ?? "").trim();
  if (clean.length <= 6) return "••••";
  const prefix = clean.startsWith("+91") ? "+91 " : clean.slice(0, 3) + " ";
  return `${prefix}•••••• ${clean.slice(-4)}`;
}

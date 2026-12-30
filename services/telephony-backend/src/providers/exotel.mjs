/**
 * ASTRA Phase 4 — Exotel (India-First) Telephony Provider Adapter.
 *
 * Selected primary provider for domestic Indian mobile calling (+91):
 *   - Supports Indian virtual CallerId & transactional calls (CallType: "trans")
 *   - Supports real-time bidirectional WebSocket streaming via AgentStream / Voicebot Applet
 *     (PCM linear16, 8 kHz default / 16 kHz recommended)
 *   - Supports StatusCallback webhooks (`answered`, `terminal`, `both`)
 *   - Recording defaults strictly to FALSE (consent-based only)
 *
 * Never fakes call success: if server-side credentials or AppEngine Flow URL are
 * missing, returns `{ ok: false, code: "provider_not_configured" }`.
 */

import { isValidE164 } from "../security.mjs";

export function readExotelConfig(env = process.env) {
  const sid = String(env.EXOTEL_ACCOUNT_SID ?? "").trim();
  const apiKey = String(env.EXOTEL_API_KEY ?? "").trim();
  const apiToken = String(env.EXOTEL_API_TOKEN ?? "").trim();
  const callerId = String(env.EXOTEL_CALLER_ID ?? "").trim();
  const flowUrl = String(env.EXOTEL_FLOW_URL ?? "").trim();
  const subdomain = String(env.EXOTEL_SUBDOMAIN ?? "api.exotel.com").trim();
  const statusCallbackUrl = String(env.EXOTEL_STATUS_CALLBACK_URL ?? "").trim();
  const sampleRate = Number(env.EXOTEL_STREAM_SAMPLE_RATE ?? 16000);

  const missing = [];
  if (!sid) missing.push("EXOTEL_ACCOUNT_SID");
  if (!apiKey) missing.push("EXOTEL_API_KEY");
  if (!apiToken) missing.push("EXOTEL_API_TOKEN");
  if (!callerId) missing.push("EXOTEL_CALLER_ID");
  if (!flowUrl) missing.push("EXOTEL_FLOW_URL");

  return {
    provider: "exotel",
    configured: missing.length === 0,
    missing,
    sid,
    apiKey,
    apiToken,
    callerId,
    flowUrl,
    subdomain,
    statusCallbackUrl,
    sampleRate: [8000, 16000, 24000].includes(sampleRate) ? sampleRate : 16000,
  };
}

export function mapExotelStatusToAstra(rawStatus) {
  const s = String(rawStatus ?? "").trim().toLowerCase();
  switch (s) {
    case "queued":
      return "INITIATING";
    case "ringing":
      return "RINGING";
    case "in-progress":
    case "answered":
      return "CONNECTED";
    case "completed":
      return "COMPLETED";
    case "canceled":
    case "cancelled":
      return "CANCELLED";
    case "busy":
    case "no-answer":
    case "failed":
    default:
      return "FAILED";
  }
}

export function buildExotelConnectRequest({
  config,
  toNumber,
  callId,
  timeLimitSec = 600,
  timeoutSec = 30,
  record = false,
}) {
  if (!isValidE164(toNumber)) {
    throw Object.assign(new Error("Destination phone number must be valid E.164 (e.g. +919876543210)."), {
      code: "invalid_number",
    });
  }
  const url = `https://${config.subdomain}/v1/Accounts/${encodeURIComponent(config.sid)}/Calls/connect.json`;
  const form = new URLSearchParams({
    From: toNumber,
    CallerId: config.callerId,
    Url: config.flowUrl,
    CallType: "trans",
    TimeLimit: String(Math.min(Math.max(30, timeLimitSec), 3600)),
    TimeOut: String(Math.min(Math.max(15, timeoutSec), 60)),
    Record: record ? "true" : "false",
    CustomField: String(callId).slice(0, 200),
  });
  if (config.statusCallbackUrl) {
    form.set("StatusCallback", config.statusCallbackUrl);
    form.set("StatusCallbackEvents[0]", "terminal");
    form.set("StatusCallbackEvents[1]", "answered");
  }
  const basic = Buffer.from(`${config.apiKey}:${config.apiToken}`).toString("base64");
  return {
    url,
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  };
}

export async function initiateExotelCall({ config, toNumber, callId, timeLimitSec, fetchImpl = fetch }) {
  if (!config.configured) {
    return {
      ok: false,
      code: "provider_not_configured",
      error: `Exotel not configured on server. Missing: ${config.missing.join(", ")}`,
    };
  }
  const req = buildExotelConnectRequest({ config, toNumber, callId, timeLimitSec, record: false });
  const resp = await fetchImpl(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  const text = await resp.text();
  if (!resp.ok) {
    return {
      ok: false,
      code: "provider_http_error",
      status: resp.status,
      error: text.slice(0, 300),
    };
  }
  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: "provider_bad_response", error: "Provider returned non-JSON response." };
  }
  const providerCallSid = parsed?.Call?.Sid ?? parsed?.sid ?? "";
  if (!providerCallSid) {
    return { ok: false, code: "provider_missing_sid", error: "Exotel did not return a Call.Sid." };
  }
  return {
    ok: true,
    provider: "exotel",
    providerCallSid,
    rawStatus: String(parsed?.Call?.Status ?? "queued"),
  };
}

/** Exotel AgentStream bidirectional WebSocket frame helpers (PCM linear16 base64). */
export function buildAgentStreamMediaFrame(streamSid, pcmChunkBuffer) {
  return JSON.stringify({
    event: "media",
    stream_sid: streamSid,
    media: {
      payload: Buffer.from(pcmChunkBuffer).toString("base64"),
    },
  });
}

export function buildAgentStreamClearFrame(streamSid) {
  return JSON.stringify({
    event: "clear",
    stream_sid: streamSid,
  });
}

export function parseAgentStreamEvent(rawJson) {
  try {
    const msg = JSON.parse(String(rawJson));
    return { ok: true, event: String(msg.event ?? ""), streamSid: String(msg.stream_sid ?? ""), raw: msg };
  } catch {
    return { ok: false, event: "invalid", streamSid: "", raw: null };
  }
}

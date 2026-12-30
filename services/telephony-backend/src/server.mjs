/**
 * ASTRA Phase 4 — Secure Telephony Backend HTTP Server.
 *
 * Server-side ONLY holds Exotel credentials, backend auth token, and webhook secret.
 * The Android app NEVER receives telephony provider keys.
 */

import http from "node:http";
import { pathToFileURL } from "node:url";
import {
  generateSessionId,
  isValidE164,
  verifyBearerAuth,
  verifyWebhookRequest,
} from "./security.mjs";
import {
  initiateExotelCall,
  mapExotelStatusToAstra,
  readExotelConfig,
} from "./providers/exotel.mjs";
import { CallStore } from "./store.mjs";

function readBody(req, maxBytes = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error("payload_too_large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

export function createTelephonyServer({
  env = process.env,
  store = new CallStore(env.ASTRA_CALL_STORE_PATH || null),
  fetchImpl = fetch,
  activeSessions = new Map(),
} = {}) {
  const exotel = readExotelConfig(env);
  const backendToken = String(env.ASTRA_BACKEND_TOKEN ?? "").trim();
  const webhookSecret = String(env.ASTRA_WEBHOOK_SECRET ?? "").trim();
  const registeredNumber = String(env.ASTRA_REGISTERED_NUMBER ?? "").trim();
  const seenNonces = new Map();

  store.recoverOnStartup();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const method = req.method || "GET";

    if (method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "astra-telephony-backend",
        provider: exotel.provider,
        providerConfigured: exotel.configured,
        missingConfig: exotel.missing,
        registeredNumberConfigured: isValidE164(registeredNumber),
        emergencyHalted: store.state.emergencyHalted,
        indiaComplianceRequired: true,
      });
    }

    if (method === "POST" && url.pathname === "/v1/webhooks/exotel") {
      const rawBody = await readBody(req).catch(() => "");
      const verify = verifyWebhookRequest({
        rawBody,
        signatureHex: req.headers["x-astra-signature"],
        timestampHeader: req.headers["x-astra-timestamp"],
        nonceHeader: req.headers["x-astra-nonce"],
        secret: webhookSecret,
        seenNonces,
      });
      if (!verify.ok) return sendJson(res, 401, { ok: false, error: verify.reason });

      let payload = {};
      try {
        payload = JSON.parse(rawBody || "{}");
      } catch {
        return sendJson(res, 400, { ok: false, error: "invalid_json" });
      }
      const callId = String(payload.CustomField || payload.callId || "").trim();
      const rawStatus = String(payload.Status || payload.status || "").trim();
      const existing = store.get(callId);
      if (!existing) return sendJson(res, 404, { ok: false, error: "call_not_found" });

      const mapped = mapExotelStatusToAstra(rawStatus);
      try {
        if (existing.state !== mapped && !["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(existing.state)) {
          store.transition(callId, mapped, {
            providerCallSid: payload.CallSid || existing.providerCallSid,
            detail: `Webhook status: ${rawStatus}`,
          });
          if (["COMPLETED", "FAILED", "CANCELLED"].includes(mapped)) {
            activeSessions.get(callId)?.cancel(`webhook_${mapped.toLowerCase()}`);
            activeSessions.delete(callId);
          }
        }
        return sendJson(res, 200, { ok: true, call: store.get(callId) });
      } catch (err) {
        return sendJson(res, 409, { ok: false, error: err.code || "transition_error", message: err.message });
      }
    }

    // All /v1/* non-webhook endpoints require timing-safe Bearer auth.
    const auth = verifyBearerAuth(req.headers.authorization, backendToken);
    if (!auth.ok) return sendJson(res, 401, { ok: false, error: auth.reason });

    if (method === "GET" && url.pathname === "/v1/calls") {
      return sendJson(res, 200, { ok: true, calls: store.list(50), events: store.events(100) });
    }

    if (method === "POST" && url.pathname === "/v1/emergency/stop") {
      for (const [id, session] of activeSessions.entries()) {
        session.cancel("emergency_stop");
        activeSessions.delete(id);
      }
      const cancelledIds = store.cancelAllActiveAndScheduled();
      return sendJson(res, 200, { ok: true, emergencyHalted: true, cancelledIds });
    }

    if (method === "POST" && url.pathname === "/v1/emergency/resume") {
      store.clearEmergencyHalt();
      return sendJson(res, 200, { ok: true, emergencyHalted: false });
    }

    if (method === "POST" && url.pathname === "/v1/calls") {
      if (store.state.emergencyHalted) {
        return sendJson(res, 423, { ok: false, error: "emergency_halted" });
      }
      const raw = await readBody(req).catch(() => "");
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return sendJson(res, 400, { ok: false, error: "invalid_json" });
      }
      if (!body.explicitlyAuthorized) {
        return sendJson(res, 403, { ok: false, error: "explicit_authorization_required" });
      }
      const target = String(body.toNumber || registeredNumber).trim();
      if (!isValidE164(target)) {
        return sendJson(res, 400, { ok: false, error: "invalid_e164_number" });
      }
      // Block silent third-party calls without explicit override flag.
      if (registeredNumber && target !== registeredNumber && !body.thirdPartyApproved) {
        return sendJson(res, 403, { ok: false, error: "third_party_requires_explicit_approval" });
      }
      if (store.callsCreatedToday() >= store.maxCallsPerDay) {
        return sendJson(res, 429, { ok: false, error: "daily_call_limit_reached" });
      }

      const id = generateSessionId("call");
      store.createCall({
        id,
        toNumber: target,
        triggerSource: body.triggerSource || "user",
        autonomous: Boolean(body.autonomous),
        importance: body.importance || "NORMAL",
        purpose: body.purpose || "ASTRA call",
      });
      store.transition(id, "AUTHORIZED", { detail: "Caller authorization verified." });
      store.transition(id, "INITIATING", { detail: "Dispatching via Exotel API." });

      const init = await initiateExotelCall({
        config: exotel,
        toNumber: target,
        callId: id,
        timeLimitSec: Number(body.timeLimitSec || 600),
        fetchImpl,
      });
      if (!init.ok) {
        store.transition(id, "FAILED", { failureReason: init.code || "provider_error", detail: init.error });
        const status = init.code === "provider_not_configured" ? 503 : 502;
        return sendJson(res, status, { ok: false, error: init.code, message: init.error, call: store.get(id) });
      }
      store.transition(id, "RINGING", { providerCallSid: init.providerCallSid, detail: "Exotel accepted call." });
      return sendJson(res, 201, { ok: true, call: store.get(id) });
    }

    if (method === "POST" && url.pathname === "/v1/calls/schedule") {
      if (store.state.emergencyHalted) {
        return sendJson(res, 423, { ok: false, error: "emergency_halted" });
      }
      const raw = await readBody(req).catch(() => "");
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return sendJson(res, 400, { ok: false, error: "invalid_json" });
      }
      const target = String(body.toNumber || registeredNumber).trim();
      const scheduledFor = Number(body.scheduledFor);
      if (!isValidE164(target) || !Number.isFinite(scheduledFor) || scheduledFor <= Date.now()) {
        return sendJson(res, 400, { ok: false, error: "invalid_schedule_request" });
      }
      const id = generateSessionId("sched");
      const rec = store.createCall({
        id,
        toNumber: target,
        triggerSource: body.triggerSource || "schedule",
        autonomous: Boolean(body.autonomous),
        importance: body.importance || "NORMAL",
        purpose: body.purpose || "Scheduled ASTRA briefing",
        scheduledFor,
      });
      return sendJson(res, 201, { ok: true, call: rec });
    }

    const cancelMatch = /^\/v1\/calls\/([A-Za-z0-9_-]+)\/cancel$/.exec(url.pathname);
    if (method === "POST" && cancelMatch) {
      const id = cancelMatch[1];
      const existing = store.get(id);
      if (!existing) return sendJson(res, 404, { ok: false, error: "call_not_found" });
      activeSessions.get(id)?.cancel("user_cancelled");
      activeSessions.delete(id);
      if (!["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(existing.state)) {
        store.transition(id, "CANCELLED", { failureReason: "user_cancelled", detail: "Cancelled by user." });
      }
      return sendJson(res, 200, { ok: true, call: store.get(id) });
    }

    const getMatch = /^\/v1\/calls\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (method === "GET" && getMatch) {
      const rec = store.get(getMatch[1]);
      return rec ? sendJson(res, 200, { ok: true, call: rec }) : sendJson(res, 404, { ok: false, error: "call_not_found" });
    }

    return sendJson(res, 404, { ok: false, error: "not_found" });
  });

  return { server, store, activeSessions, exotel };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const port = Number(process.env.PORT || 8787);
  const { server } = createTelephonyServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`ASTRA telephony backend listening on http://127.0.0.1:${port}`);
  });
}

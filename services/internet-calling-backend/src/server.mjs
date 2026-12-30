/**
 * ASTRA Phase 5 — Internet-Only AI Calling Backend Server (LiveKit + FCM).
 *
 * Works strictly over Wi-Fi / mobile data — NO SIM or Exotel required!
 * Preserves existing Exotel backend separately in `services/telephony-backend/`.
 */

import http from "node:http";
import { pathToFileURL } from "node:url";
import {
  mintLiveKitToken,
  readLiveKitConfig,
} from "./livekitToken.mjs";
import { readFcmConfig, sendIncomingCallPush } from "./push.mjs";
import {
  mintDeviceToken,
  randomId,
  SlidingRateLimiter,
  verifyBearer,
  verifyDeviceToken,
} from "./security.mjs";
import { InternetCallStore } from "./store.mjs";

function readJsonBody(req, maxBytes = 64 * 1024) {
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
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

export function createInternetCallingServer({
  env = process.env,
  store = new InternetCallStore(env.ASTRA_ICALL_STORE_PATH || null),
  fetchImpl = fetch,
  rateLimiter = new SlidingRateLimiter(60, 60_000),
} = {}) {
  const masterToken = String(env.ASTRA_ICALL_BACKEND_TOKEN ?? "").trim();
  const deviceSecret = String(env.ASTRA_DEVICE_TOKEN_SECRET ?? masterToken).trim();
  const livekit = readLiveKitConfig(env);
  const fcm = readFcmConfig(env);
  const maxDailyCalls = Number(env.ASTRA_MAX_DAILY_CALLS ?? 12);

  store.recoverOnStartup();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const method = req.method || "GET";
    const ip = req.socket?.remoteAddress || "local";

    if (!rateLimiter.allow(ip)) {
      return sendJson(res, 429, { ok: false, error: "rate_limited" });
    }

    if (method === "GET" && url.pathname === "/health") {
      store.expireStaleRinging();
      return sendJson(res, 200, {
        ok: true,
        service: "astra-internet-calling-backend",
        mode: "internet-only",
        requiresSim: false,
        livekitConfigured: livekit.configured,
        livekitMissing: livekit.missing,
        fcmConfigured: fcm.configured,
        fcmMissing: fcm.missing,
        registeredDevices: store.listDevices().length,
        emergencyHalted: store.state.emergencyHalted,
      });
    }

    // Auth: either backend master Bearer token OR valid short-lived device token.
    const masterAuth = verifyBearer(req.headers.authorization, masterToken);
    const bearerVal = String(req.headers.authorization ?? "").startsWith("Bearer ")
      ? String(req.headers.authorization).slice(7).trim()
      : "";
    const devAuth = !masterAuth.ok ? verifyDeviceToken(bearerVal, deviceSecret) : { ok: false };
    if (!masterAuth.ok && !devAuth.ok) {
      return sendJson(res, 401, { ok: false, error: "unauthorized" });
    }

    // Device Registration (requires master token or matching device token on refresh).
    if (method === "POST" && url.pathname === "/v1/devices/register") {
      if (!masterAuth.ok) return sendJson(res, 403, { ok: false, error: "master_token_required" });
      const body = await readJsonBody(req).catch(() => null);
      if (!body) return sendJson(res, 400, { ok: false, error: "invalid_json" });
      const id = String(body.deviceId || randomId("dev")).trim();
      const dev = store.registerDevice({
        id,
        label: body.label || "Samsung Galaxy A33",
        platform: body.platform || "android",
        pushToken: body.pushToken || "",
      });
      const deviceToken = mintDeviceToken(dev.id, deviceSecret, 86_400);
      return sendJson(res, 201, {
        ok: true,
        device: { id: dev.id, label: dev.label, platform: dev.platform, hasPushToken: Boolean(dev.pushToken) },
        deviceToken,
        expiresInSec: 86_400,
      });
    }

    if (method === "POST" && url.pathname === "/v1/devices/refresh") {
      const id = devAuth.ok ? devAuth.deviceId : String((await readJsonBody(req).catch(() => ({}))).deviceId || "");
      const dev = store.getDevice(id);
      if (!dev) return sendJson(res, 404, { ok: false, error: "device_not_found" });
      dev.lastSeenAt = Date.now();
      store.persist();
      const deviceToken = mintDeviceToken(dev.id, deviceSecret, 86_400);
      return sendJson(res, 200, { ok: true, deviceToken, expiresInSec: 86_400 });
    }

    const delDev = /^\/v1\/devices\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (method === "DELETE" && delDev) {
      if (!masterAuth.ok && (!devAuth.ok || devAuth.deviceId !== delDev[1])) {
        return sendJson(res, 403, { ok: false, error: "forbidden" });
      }
      const removed = store.removeDevice(delDev[1]);
      return removed ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { ok: false, error: "device_not_found" });
    }

    if (method === "POST" && url.pathname === "/v1/emergency/stop") {
      const cancelledIds = store.emergencyStopAll();
      return sendJson(res, 200, { ok: true, emergencyHalted: true, cancelledIds });
    }

    if (method === "POST" && url.pathname === "/v1/emergency/resume") {
      if (!masterAuth.ok) return sendJson(res, 403, { ok: false, error: "master_token_required" });
      store.clearEmergencyStop();
      return sendJson(res, 200, { ok: true, emergencyHalted: false });
    }

    if (method === "GET" && url.pathname === "/v1/calls") {
      store.expireStaleRinging();
      return sendJson(res, 200, { ok: true, calls: store.listCalls(50), events: store.state.events.slice(0, 100) });
    }

    if (method === "POST" && url.pathname === "/v1/calls") {
      if (store.state.emergencyHalted) return sendJson(res, 423, { ok: false, error: "emergency_halted" });
      const body = await readJsonBody(req).catch(() => null);
      if (!body) return sendJson(res, 400, { ok: false, error: "invalid_json" });

      const deviceId = String(body.deviceId || "").trim();
      const dev = store.getDevice(deviceId);
      if (!dev) return sendJson(res, 404, { ok: false, error: "device_not_registered" });

      if (body.dedupeKey && store.isDuplicate(body.dedupeKey)) {
        return sendJson(res, 409, { ok: false, error: "duplicate_call_suppressed" });
      }
      const todayKey = new Date().toISOString().slice(0, 10);
      const countToday = store
        .listCalls(500)
        .filter((c) => new Date(c.createdAt).toISOString().slice(0, 10) === todayKey && c.state !== "cancelled").length;
      if (countToday >= maxDailyCalls) {
        return sendJson(res, 429, { ok: false, error: "daily_call_limit_reached" });
      }

      const callId = randomId("icall");
      const roomName = `astra-${callId}`;
      const call = store.createCall({
        id: callId,
        roomName,
        deviceId: dev.id,
        reason: body.reason || "ASTRA wants to speak with you.",
        severity: body.severity || "HIGH",
        autonomous: Boolean(body.autonomous),
        dedupeKey: body.dedupeKey || "",
      });

      // Attempt real FCM push delivery (honest status — never fakes ringing!).
      const push = await sendIncomingCallPush({
        config: fcm,
        pushToken: dev.pushToken,
        call,
        fetchImpl,
      });
      if (!push.ok) {
        store.transition(callId, "failed", {
          pushStatus: push.code,
          endReason: push.code,
          detail: push.error,
        });
        return sendJson(res, push.code === "fcm_not_configured" ? 503 : 502, {
          ok: false,
          error: push.code,
          message: push.error,
          call: store.getCall(callId),
        });
      }

      store.transition(callId, "ringing", { pushStatus: "sent", detail: "FCM incoming call push accepted." });
      const agentToken = livekit.configured
        ? mintLiveKitToken({
            apiKey: livekit.apiKey,
            apiSecret: livekit.apiSecret,
            identity: "astra-agent",
            roomName,
            name: "ASTRA",
          })
        : "";
      return sendJson(res, 201, {
        ok: true,
        call: store.getCall(callId),
        livekitUrl: livekit.url,
        livekitConfigured: livekit.configured,
        agentTokenIssued: Boolean(agentToken),
      });
    }

    const actionMatch = /^\/v1\/calls\/([A-Za-z0-9_-]+)\/(answer|media-connected|decline|end|cancel|reconnect)$/.exec(url.pathname);
    if (method === "POST" && actionMatch) {
      const [, callId, action] = actionMatch;
      const call = store.getCall(callId);
      if (!call) return sendJson(res, 404, { ok: false, error: "call_not_found" });
      if (devAuth.ok && call.deviceId !== devAuth.deviceId) {
        return sendJson(res, 403, { ok: false, error: "device_mismatch" });
      }
      store.expireStaleRinging();
      const fresh = store.getCall(callId);
      if (action === "answer") {
        if (!livekit.configured) {
          return sendJson(res, 503, { ok: false, error: "livekit_not_configured", call: fresh });
        }
        try {
          // NOTE: Answering enters `connecting`, NEVER `connected` before real ICE/media proof!
          store.transition(callId, "connecting", { detail: "User answered; issuing short-lived LiveKit token." });
          const calleeToken = mintLiveKitToken({
            apiKey: livekit.apiKey,
            apiSecret: livekit.apiSecret,
            identity: fresh.deviceId,
            roomName: fresh.roomName,
            name: "Owner",
            ttlSec: 300,
          });
          return sendJson(res, 200, {
            ok: true,
            call: store.getCall(callId),
            livekitUrl: livekit.url,
            calleeToken,
          });
        } catch (err) {
          return sendJson(res, 409, { ok: false, error: err.code || "invalid_transition", message: err.message });
        }
      }
      if (action === "media-connected") {
        try {
          store.transition(callId, "connected", { detail: "Genuine WebRTC/LiveKit media track connected." });
          return sendJson(res, 200, { ok: true, call: store.getCall(callId) });
        } catch (err) {
          return sendJson(res, 409, { ok: false, error: err.code, message: err.message });
        }
      }
      if (action === "reconnect") {
        try {
          store.transition(callId, "reconnecting", { detail: "Network drop detected; attempting reconnection." });
          return sendJson(res, 200, { ok: true, call: store.getCall(callId) });
        } catch (err) {
          return sendJson(res, 409, { ok: false, error: err.code, message: err.message });
        }
      }
      const targetState = action === "decline" ? "declined" : action === "cancel" ? "cancelled" : "ended";
      try {
        store.transition(callId, targetState, { endReason: action, detail: `Call ${targetState} by caller/user.` });
        return sendJson(res, 200, { ok: true, call: store.getCall(callId) });
      } catch (err) {
        return sendJson(res, 409, { ok: false, error: err.code, message: err.message });
      }
    }

    const getMatch = /^\/v1\/calls\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (method === "GET" && getMatch) {
      store.expireStaleRinging();
      const c = store.getCall(getMatch[1]);
      return c ? sendJson(res, 200, { ok: true, call: c }) : sendJson(res, 404, { ok: false, error: "call_not_found" });
    }

    return sendJson(res, 404, { ok: false, error: "not_found" });
  });

  return { server, store, livekit, fcm };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const port = Number(process.env.PORT || 8790);
  const { server } = createInternetCallingServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`ASTRA internet-calling backend listening on http://127.0.0.1:${port}`);
  });
}

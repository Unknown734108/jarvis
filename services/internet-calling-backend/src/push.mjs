/**
 * ASTRA Phase 5 — FCM HTTP v1 High-Priority Incoming Call Push Adapter.
 *
 * Firebase Cloud Messaging is FREE ($0 on Spark & Blaze).
 * NEVER fakes push delivery: returns `{ ok: false, code: "fcm_not_configured" }`
 * when server-side FCM credentials are absent.
 */

export function readFcmConfig(env = process.env) {
  const projectId = String(env.FCM_PROJECT_ID ?? "").trim();
  const accessToken = String(env.FCM_ACCESS_TOKEN ?? "").trim();
  const missing = [];
  if (!projectId) missing.push("FCM_PROJECT_ID");
  if (!accessToken) missing.push("FCM_ACCESS_TOKEN");
  return {
    configured: missing.length === 0,
    missing,
    projectId,
    accessToken,
  };
}

export function buildIncomingCallFcmPayload({ pushToken, call }) {
  return {
    message: {
      token: pushToken,
      android: {
        priority: "HIGH",
        ttl: "45s",
      },
      data: {
        type: "astra_incoming_call",
        callId: String(call.id),
        roomName: String(call.roomName),
        callerName: "ASTRA",
        reason: String(call.reason || "Important update").slice(0, 140),
        severity: String(call.severity || "HIGH"),
        expiresAt: String(call.expiresAt),
        sentAt: String(Date.now()),
      },
    },
  };
}

export async function sendIncomingCallPush({ config, pushToken, call, fetchImpl = fetch }) {
  if (!pushToken) {
    return { ok: false, code: "missing_push_token", error: "Device has no registered FCM push token." };
  }
  if (!config.configured) {
    return {
      ok: false,
      code: "fcm_not_configured",
      error: `FCM not configured on server. Missing: ${config.missing.join(", ")}`,
    };
  }
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`;
  const resp = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildIncomingCallFcmPayload({ pushToken, call })),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    return { ok: false, code: "fcm_http_error", status: resp.status, error: errText.slice(0, 240) };
  }
  const json = await resp.json().catch(() => ({}));
  return { ok: true, messageName: String(json.name ?? "") };
}

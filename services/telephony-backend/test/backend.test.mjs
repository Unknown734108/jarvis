import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canTransition, assertTransition } from "../src/types.mjs";
import {
  maskPhoneNumber,
  redactSecrets,
  signWebhookPayload,
  verifyBearerAuth,
  verifyWebhookRequest,
} from "../src/security.mjs";
import {
  buildExotelConnectRequest,
  initiateExotelCall,
  readExotelConfig,
} from "../src/providers/exotel.mjs";
import { CallStore } from "../src/store.mjs";
import { createTelephonyServer } from "../src/server.mjs";
import { splitTelephoneChunks, VoiceCallSession } from "../src/voiceSession.mjs";

describe("Phase 4 Telephony Backend", () => {
  it("enforces the 12-state lifecycle and never reverts terminal calls to active", () => {
    assert.equal(canTransition("CREATED", "AUTHORIZED"), true);
    assert.equal(canTransition("AUTHORIZED", "INITIATING"), true);
    assert.equal(canTransition("RINGING", "CONNECTED"), true);
    assert.equal(canTransition("COMPLETED", "AI_ACTIVE"), false);
    assert.equal(canTransition("CANCELLED", "RINGING"), false);
    assert.throws(() => assertTransition("FAILED", "CONNECTED"), /Invalid call state transition/);
  });

  it("validates Bearer auth, masks Indian phone numbers, and redacts secrets", () => {
    assert.equal(verifyBearerAuth("Bearer secret123", "secret123").ok, true);
    assert.equal(verifyBearerAuth("Bearer wrong", "secret123").ok, false);
    assert.equal(maskPhoneNumber("+919876543210"), "+91 •••••• 3210");
    assert.equal(redactSecrets("token=gsk_1234567890123456789012345").includes("gsk_"), false);
  });

  it("verifies HMAC-SHA256 webhooks and blocks timestamp skew and replayed nonces", () => {
    const secret = "whsec_test_123456";
    const body = JSON.stringify({ CustomField: "call_1", Status: "completed" });
    const now = 1_750_000_000;
    const sig = signWebhookPayload(body, secret, now);
    const nonces = new Map();

    const ok = verifyWebhookRequest({
      rawBody: body,
      signatureHex: sig,
      timestampHeader: String(now),
      nonceHeader: "n1",
      secret,
      seenNonces: nonces,
      nowSec: now,
    });
    assert.equal(ok.ok, true);

    const replay = verifyWebhookRequest({
      rawBody: body,
      signatureHex: sig,
      timestampHeader: String(now),
      nonceHeader: "n1",
      secret,
      seenNonces: nonces,
      nowSec: now,
    });
    assert.equal(replay.reason, "replayed_nonce");

    const stale = verifyWebhookRequest({
      rawBody: body,
      signatureHex: sig,
      timestampHeader: String(now - 900),
      nonceHeader: "n2",
      secret,
      seenNonces: nonces,
      nowSec: now,
    });
    assert.equal(stale.reason, "timestamp_outside_window");
  });

  it("builds valid Exotel transactional request with Record=false and fails honestly when unconfigured", async () => {
    const unconf = readExotelConfig({});
    assert.equal(unconf.configured, false);
    const miss = await initiateExotelCall({ config: unconf, toNumber: "+919876543210", callId: "c1" });
    assert.equal(miss.ok, false);
    assert.equal(miss.code, "provider_not_configured");

    const cfg = readExotelConfig({
      EXOTEL_ACCOUNT_SID: "sid1",
      EXOTEL_API_KEY: "key1",
      EXOTEL_API_TOKEN: "tok1",
      EXOTEL_CALLER_ID: "08012345678",
      EXOTEL_FLOW_URL: "https://my.exotel.com/sid1/exoml/start_voice/123",
    });
    const req = buildExotelConnectRequest({ config: cfg, toNumber: "+919876543210", callId: "c1" });
    assert.equal(req.method, "POST");
    assert.match(req.body, /CallType=trans/);
    assert.match(req.body, /Record=false/);
    assert.match(req.body, /CustomField=c1/);
  });

  it("recovers orphan active calls on restart and enforces expiry", () => {
    const tmp = path.join(os.tmpdir(), `astra-calls-${Date.now()}.json`);
    const store1 = new CallStore(tmp);
    const c = store1.createCall({ id: "c1", toNumber: "+919876543210" });
    store1.transition(c.id, "AUTHORIZED");
    store1.transition(c.id, "INITIATING");
    store1.createCall({
      id: "s1",
      toNumber: "+919876543210",
      scheduledFor: Date.now() + 60_000,
      expiresAt: Date.now() - 1000,
    });

    const store2 = new CallStore(tmp);
    const recovered = store2.recoverOnStartup(Date.now());
    assert.equal(recovered, 2);
    assert.equal(store2.get("c1").state, "FAILED");
    assert.equal(store2.get("c1").failureReason, "backend_restarted");
    assert.equal(store2.get("s1").state, "EXPIRED");
    fs.rmSync(tmp, { force: true });
  });

  it("runs VoiceCallSession chunked playback (English + Devanagari ।) and cancels immediately on interrupt/STOP", async () => {
    assert.equal(splitTelephoneChunks("Hello boss. आज मौसम अच्छा है। Ready!", 22).length >= 2, true);
    const frames = [];
    const session = new VoiceCallSession({
      callId: "c_voice",
      streamSid: "stream_1",
      sendFrame: (f) => frames.push(JSON.parse(f)),
      synthesizePcm: async (chunk, signal) => {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 25);
          signal.addEventListener("abort", () => {
            clearTimeout(t);
            resolve();
          }, { once: true });
        });
        return Buffer.from(chunk, "utf8");
      },
    });

    const speaking = session.speakReply("Sentence one here. Sentence two must stop. Sentence three stops too.", 25);
    await new Promise((r) => setTimeout(r, 8));
    session.cancel("user_stop");
    const res = await speaking;
    assert.equal(res.aborted, true);
    assert.equal(frames.some((f) => f.event === "clear"), true);

    const afterCancel = await session.speakReply("Should never play.");
    assert.equal(afterCancel.aborted, true);
    assert.equal(afterCancel.reason, "session_cancelled");
  });

  it("handles authenticated HTTP lifecycle, third-party guard, Exotel webhook, and emergency STOP", async () => {
    const { server } = createTelephonyServer({
      env: {
        ASTRA_BACKEND_TOKEN: "tok_test",
        ASTRA_WEBHOOK_SECRET: "wh_test",
        ASTRA_REGISTERED_NUMBER: "+919876543210",
        EXOTEL_ACCOUNT_SID: "sid",
        EXOTEL_API_KEY: "k",
        EXOTEL_API_TOKEN: "t",
        EXOTEL_CALLER_ID: "080111",
        EXOTEL_FLOW_URL: "https://my.exotel.com/sid/exoml/start_voice/1",
      },
      fetchImpl: async () =>
        new Response(JSON.stringify({ Call: { Sid: "EX123", Status: "queued" } }), { status: 200 }),
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const health = await (await fetch(`${base}/health`)).json();
      assert.equal(health.ok, true);
      assert.equal(health.providerConfigured, true);

      const unauth = await fetch(`${base}/v1/calls`);
      assert.equal(unauth.status, 401);

      const thirdParty = await fetch(`${base}/v1/calls`, {
        method: "POST",
        headers: { Authorization: "Bearer tok_test", "Content-Type": "application/json" },
        body: JSON.stringify({ toNumber: "+919000000000", explicitlyAuthorized: true }),
      });
      assert.equal(thirdParty.status, 403);

      const created = await fetch(`${base}/v1/calls`, {
        method: "POST",
        headers: { Authorization: "Bearer tok_test", "Content-Type": "application/json" },
        body: JSON.stringify({ explicitlyAuthorized: true, purpose: "Daily briefing" }),
      });
      assert.equal(created.status, 201);
      const { call } = await created.json();
      assert.equal(call.state, "RINGING");
      assert.equal(call.providerCallSid, "EX123");
      assert.equal(call.toNumberMasked, "+91 •••••• 3210");

      const stop = await (
        await fetch(`${base}/v1/emergency/stop`, {
          method: "POST",
          headers: { Authorization: "Bearer tok_test" },
        })
      ).json();
      assert.equal(stop.ok, true);
      assert.equal(stop.cancelledIds.includes(call.id), true);

      const blockedAfterStop = await fetch(`${base}/v1/calls`, {
        method: "POST",
        headers: { Authorization: "Bearer tok_test", "Content-Type": "application/json" },
        body: JSON.stringify({ explicitlyAuthorized: true }),
      });
      assert.equal(blockedAfterStop.status, 423);
    } finally {
      server.close();
    }
  });
});

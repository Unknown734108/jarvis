import { describe, expect, it, vi } from "vitest";
import { EventLogStore } from "./eventLog";
import { InternetCallingClient } from "./internetCalling";
import type { KV } from "./memory/store";

function memKV(): KV {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => {
      map.set(k, v);
    },
    remove: (k) => {
      map.delete(k);
    },
  };
}

describe("Phase 5 InternetCallingClient", () => {
  it("suppresses duplicates, rejects expired pushes, and enforces media-connected gate", async () => {
    const events = new EventLogStore(memKV());
    const client = new InternetCallingClient({
      kv: memKV(),
      eventLog: events,
      fetchImpl: async () =>
        new Response(JSON.stringify({ ok: true, livekitUrl: "wss://lk.test", calleeToken: "jwt_tok" }), { status: 200 }),
    });
    client.saveConfig({
      backendUrl: "https://icall.test",
      deviceId: "a33",
      deviceToken: "dev_tok",
      allowInternetCalls: true,
    });

    const now = Date.now();
    expect(
      client.receiveIncomingPush({ callId: "old", roomName: "r0", expiresAt: now - 1000, nowMs: now }).reason,
    ).toBe("expired_push");

    const ok = client.receiveIncomingPush({
      callId: "c1",
      roomName: "astra-c1",
      reason: "Urgent mission",
      expiresAt: now + 45_000,
      nowMs: now,
    });
    expect(ok.accepted).toBe(true);
    expect(client.getActiveCall()?.state).toBe("ringing");

    // Duplicate push ignored.
    expect(
      client.receiveIncomingPush({ callId: "c1", roomName: "astra-c1", expiresAt: now + 45_000, nowMs: now }).reason,
    ).toBe("duplicate_call");

    const ans = await client.answer();
    expect(ans.ok).toBe(true);
    expect(client.getActiveCall()?.state).toBe("connecting"); // NOT connected yet!

    client.confirmMediaConnected(now + 2_000);
    expect(client.getActiveCall()?.state).toBe("connected");
    expect(client.toggleMute()).toBe(true);
    expect(client.toggleSpeaker()).toBe(true);
  });

  it("halts active calls, invokes STOP hooks, and disables internet calls on Emergency STOP", () => {
    const events = new EventLogStore(memKV());
    const client = new InternetCallingClient({ kv: memKV(), eventLog: events });
    const hook = vi.fn();
    client.onEmergencyStop(hook);
    client.saveConfig({ allowInternetCalls: true });
    client.receiveIncomingPush({
      callId: "c2",
      roomName: "astra-c2",
      expiresAt: Date.now() + 45_000,
    });

    client.emergencyStop();
    expect(hook).toHaveBeenCalledOnce();
    expect(client.getActiveCall()?.state).toBe("cancelled");
    expect(client.getConfig().allowInternetCalls).toBe(false);
    expect(events.list().some((e) => e.title.includes("Emergency STOP"))).toBe(true);
  });
});

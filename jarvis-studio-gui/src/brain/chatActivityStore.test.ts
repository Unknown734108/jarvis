import { describe, expect, it } from "vitest";
import {
  CHAT_ACTIVITY_KEY,
  ChatActivityStore,
  MAX_CHAT_ACTIVITY_ENTRIES,
  describeActionSpec,
} from "./chatActivityStore";

function memKv() {
  const map = new Map<string, string>();
  return {
    map,
    get: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    set: (k: string, v: string) => {
      map.set(k, v);
    },
    remove: (k: string) => {
      map.delete(k);
    },
  };
}

describe("ChatActivityStore", () => {
  it("tracks running -> succeeded/failed/cancelled transitions linked to conversation and message", () => {
    const kv = memKv();
    const store = new ChatActivityStore(kv);

    const startOk = store.recordStart({
      conversationId: "conv_1",
      messageId: "msg_1",
      tool: "weather",
      detail: "Bengaluru",
      now: 1000,
    });
    expect(startOk?.status).toBe("running");

    const doneOk = store.recordFinish({
      id: startOk?.id,
      conversationId: "conv_1",
      messageId: "msg_1",
      tool: "weather",
      status: "succeeded",
      summary: "24°C, partly cloudy",
      now: 1200,
    });
    expect(doneOk?.status).toBe("succeeded");

    const startFail = store.recordStart({
      conversationId: "conv_1",
      messageId: "msg_1",
      tool: "send_message",
      now: 1300,
    });
    store.recordFinish({
      id: startFail?.id,
      conversationId: "conv_1",
      messageId: "msg_1",
      tool: "send_message",
      status: "failed",
      summary: "WhatsApp not installed",
      error: "app_missing",
      now: 1400,
    });

    store.recordFinish({
      conversationId: "conv_2",
      messageId: "msg_9",
      tool: "set_timer",
      status: "cancelled",
      summary: "Stopped by user",
      error: "cancelled",
      now: 1500,
    });

    expect(store.listForConversation("conv_1").length).toBe(2);
    expect(store.listForMessage("conv_1", "msg_1").map((e) => e.status)).toEqual([
      "succeeded",
      "failed",
    ]);
    expect(store.listForConversation("conv_2").map((e) => e.status)).toEqual(["cancelled"]);
    expect(store.countsByConversation()).toEqual({ conv_1: 2, conv_2: 1 });
  });

  it("persists across simulated restarts and marks leftover running entries as interrupted", () => {
    const kv = memKv();
    const session1 = new ChatActivityStore(kv);
    session1.recordStart({
      conversationId: "conv_a",
      messageId: "msg_a",
      tool: "phone_task",
      detail: "Open Bluetooth settings",
      now: 2000,
    });

    // Fresh instance simulates app restart (empty liveIds set).
    const session2 = new ChatActivityStore(kv);
    const updated = session2.markInterrupted(5000);
    expect(updated).toBe(1);

    const rows = session2.listForConversation("conv_a");
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe("interrupted");
    expect(rows[0].error).toContain("Interrupted");
  });

  it("enforces the 640-entry hard limit by evicting oldest non-live entries", () => {
    const kv = memKv();
    const store = new ChatActivityStore(kv);

    store.recordStart({
      id: "live_keep",
      conversationId: "conv_live",
      messageId: "msg_live",
      tool: "live_tool",
      now: 1,
    });
    for (let i = 0; i < MAX_CHAT_ACTIVITY_ENTRIES + 25; i++) {
      store.recordFinish({
        id: `done_${i}`,
        conversationId: "conv_bulk",
        messageId: `msg_${i}`,
        tool: "device_control",
        status: "succeeded",
        summary: `Step ${i}`,
        now: 100 + i,
      });
    }

    const all = store.listAll();
    expect(all.length).toBe(MAX_CHAT_ACTIVITY_ENTRIES);
    // Live entry is preserved; oldest finished entries are evicted.
    expect(all.some((e) => e.id === "live_keep")).toBe(true);
    expect(all.some((e) => e.id === "done_0")).toBe(false);
    expect(all.some((e) => e.id === `done_${MAX_CHAT_ACTIVITY_ENTRIES + 24}`)).toBe(true);
  });

  it("survives corrupted storage and supports scoped deletion", () => {
    const kv = memKv();
    kv.map.set(CHAT_ACTIVITY_KEY, "{broken json");
    const store = new ChatActivityStore(kv);
    expect(store.listAll()).toEqual([]);

    store.recordFinish({
      conversationId: "c1",
      messageId: "m1",
      tool: "weather",
      status: "succeeded",
      summary: "Sunny",
    });
    store.recordFinish({
      conversationId: "c2",
      messageId: "m2",
      tool: "alarm",
      status: "succeeded",
      summary: "Set",
    });
    store.deleteForConversation("c1");
    expect(store.listAll().map((e) => e.conversationId)).toEqual(["c2"]);

    store.keepOnlyConversations([]);
    expect(store.listAll()).toEqual([]);
  });

  it("describes action specs concisely", () => {
    expect(describeActionSpec({ type: "web_search", query: "Mumbai weather" })).toBe(
      "Mumbai weather",
    );
    expect(describeActionSpec(null)).toBe("");
  });
});

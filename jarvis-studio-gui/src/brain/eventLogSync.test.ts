import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventLogStore } from "./eventLog";
import { recordActivityEvent, resetEventLogSyncDedupe } from "./eventLogSync";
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

describe("eventLogSync", () => {
  beforeEach(() => {
    resetEventLogSyncDedupe();
  });

  it("persists redacted event locally and mirrors to native EventLog bridge", async () => {
    const store = new EventLogStore(memKV());
    const mirrorNative = vi.fn(async () => ({ ok: true, summary: "saved" }));

    const res = await recordActivityEvent(
      {
        category: "system",
        title: "Key check",
        detail: `Failed with ${["AIza", "SyDUMMYKEY123456789012345678901234"].join("")}`,
        outcome: "failed",
        ts: 10_000,
      },
      { store, mirrorNative },
    );

    expect(res.recorded).toBe(true);
    expect(res.nativeSynced).toBe(true);
    expect(res.entry?.detail).not.toContain("AIzaSyDUMMYKEY");
    expect(mirrorNative).toHaveBeenCalledTimes(1);
    expect(store.list()).toHaveLength(1);
  });

  it("deduplicates bursts within 5 seconds using dedupeKey", async () => {
    const store = new EventLogStore(memKV());
    const mirrorNative = vi.fn(async () => ({ ok: true, summary: "saved" }));

    const first = await recordActivityEvent(
      { category: "task", title: "Wake error", detail: "mic busy", outcome: "failed", ts: 10_000, dedupeKey: "wake_err" },
      { store, mirrorNative },
    );
    const second = await recordActivityEvent(
      { category: "task", title: "Wake error", detail: "mic busy", outcome: "failed", ts: 12_000, dedupeKey: "wake_err" },
      { store, mirrorNative },
    );
    const third = await recordActivityEvent(
      { category: "task", title: "Wake error", detail: "mic busy", outcome: "failed", ts: 16_000, dedupeKey: "wake_err" },
      { store, mirrorNative },
    );

    expect(first.recorded).toBe(true);
    expect(second.recorded).toBe(false);
    expect(third.recorded).toBe(true);
    expect(store.list()).toHaveLength(2);
    expect(mirrorNative).toHaveBeenCalledTimes(2);
  });

  it("never throws when native EventLog bridge rejects", async () => {
    const store = new EventLogStore(memKV());
    const mirrorNative = vi.fn(async () => {
      throw new Error("bridge offline");
    });

    const res = await recordActivityEvent(
      { category: "reminder", title: "Test", detail: "Body", outcome: "info", ts: 20_000 },
      { store, mirrorNative },
    );

    expect(res.recorded).toBe(true);
    expect(res.nativeSynced).toBe(false);
    expect(store.list()).toHaveLength(1);
  });
});

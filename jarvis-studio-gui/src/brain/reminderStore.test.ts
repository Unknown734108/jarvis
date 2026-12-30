import { describe, expect, it, vi } from "vitest";
import { ReminderStore, type ReminderBridgeLike } from "./reminderStore";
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

function makeBridge(overrides: Partial<ReminderBridgeLike> = {}): ReminderBridgeLike {
  return {
    upsert: vi.fn(async () => ({ ok: true, scheduled: true, exact: true, notifications: true, summary: "ok" })),
    remove: vi.fn(async () => ({ ok: true, count: 0, summary: "removed" })),
    list: vi.fn(async () => ({ ok: true, items: [], summary: "ok" })),
    ...overrides,
  };
}

describe("ReminderStore", () => {
  it("marks reminder scheduled only when native AlarmManager confirms ok && scheduled", async () => {
    const bridge = makeBridge();
    const logEvent = vi.fn(async () => ({ recorded: true, nativeSynced: true }));
    const store = new ReminderStore({ kv: memKV(), bridge, logEvent });
    const future = Date.now() + 60 * 60_000;

    const created = await store.create({ label: "Take medicine", triggerAtMs: future, recurringDaily: true });
    expect(created.status).toBe("scheduled");
    expect(created.exact).toBe(true);
    expect(created.notificationsEnabled).toBe(true);
    expect(bridge.upsert).toHaveBeenCalledTimes(1);
    expect(logEvent).toHaveBeenCalledTimes(1);
  });

  it("keeps status as saved when running off-device (not_on_device)", async () => {
    const bridge = makeBridge({
      upsert: vi.fn(async () => ({ ok: false, code: "not_on_device", summary: "desktop" })),
    });
    const store = new ReminderStore({ kv: memKV(), bridge, logEvent: vi.fn(async () => ({ recorded: true, nativeSynced: false })) });
    const created = await store.create({ label: "Call Mom", triggerAtMs: Date.now() + 3_600_000 });
    expect(created.status).toBe("saved");
  });

  it("marks status as failed if native layer saved entry without scheduling OS alarm", async () => {
    const bridge = makeBridge({
      upsert: vi.fn(async () => ({ ok: true, scheduled: false, summary: "AlarmManager refused" })),
    });
    const store = new ReminderStore({ kv: memKV(), bridge, logEvent: vi.fn(async () => ({ recorded: true, nativeSynced: false })) });
    const created = await store.create({ label: "Stretch", triggerAtMs: Date.now() + 3_600_000 });
    expect(created.status).toBe("failed");
    expect(created.lastError).toContain("refused");
  });

  it("updates and cancels reminders honestly and reconciles missing native alarms", async () => {
    const future = Date.now() + 7_200_000;
    const bridge = makeBridge({
      list: vi.fn(async () => ({ ok: true, items: [], summary: "empty" })),
    });
    const store = new ReminderStore({ kv: memKV(), bridge, logEvent: vi.fn(async () => ({ recorded: true, nativeSynced: false })) });
    const created = await store.create({ id: "rem_1", label: "Draft notes", triggerAtMs: future });
    expect(created.status).toBe("scheduled");

    const updated = await store.update("rem_1", { label: "Draft release notes" });
    expect(updated.label).toBe("Draft release notes");
    expect(updated.status).toBe("scheduled");

    await store.reconcile();
    const afterReconcile = store.list()[0];
    expect(afterReconcile.status).toBe("saved");
    expect(afterReconcile.lastError).toContain("Missing from native scheduler");

    const cancelled = await store.cancel("rem_1");
    expect(cancelled?.status).toBe("cancelled");
    expect(store.list()).toHaveLength(0);
    expect(store.list({ includeCancelled: true })).toHaveLength(1);
    expect(bridge.remove).toHaveBeenCalledWith("rem_1");
  });
});

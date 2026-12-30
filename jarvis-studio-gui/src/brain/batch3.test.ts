import { describe, expect, it } from "vitest";
import { EventLogStore } from "./eventLog";
import { mirrorAuditEntryToEventLog } from "./eventMirror";
import { MissionStore } from "./missions";
import { DEFAULT_PROACTIVE_CONFIG, ProactiveGate } from "./proactive";
import { runProactiveTick } from "./proactiveScheduler";
import { ActionAuditLog } from "./safety";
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

describe("Batch 3 — Track G EventLog mirroring & Track H ProactiveScheduler", () => {
  it("mirrors CONFIRM/DENIED/failed audit entries with redaction and dedupe", () => {
    const events = new EventLogStore(memKV());
    const audit = new ActionAuditLog(memKV(), {
      mirror: (entry) => {
        mirrorAuditEntryToEventLog(entry, events);
        // Second call with the same entry ID must deduplicate.
        mirrorAuditEntryToEventLog(entry, events);
      },
      useGlobalMirror: false,
    });

    audit.record({
      action: "get_time",
      tier: "AUTO",
      allowed: true,
      outcome: "succeeded",
      summary: "Checked clock",
    });
    const denied = audit.record({
      action: "extract_otp",
      tier: "DENIED",
      allowed: false,
      outcome: "denied",
      summary: "Blocked otp=482910 attempt",
    });

    const list = events.list();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("DENIED: extract_otp");
    expect(list[0].detail).not.toContain("482910");
    expect(list[0].detail).toContain("[REDACTED]");
    expect(denied.id).toBeTruthy();
  });

  it("mirrors mission lifecycle transitions into EventLogStore", () => {
    const events = new EventLogStore(memKV());
    const missions = new MissionStore(memKV(), { eventLog: events });

    const m = missions.create("Organize drafts", [
      { title: "List notes", readOnly: true },
      { title: "Delete old draft", readOnly: false },
    ]);
    const s1 = missions.nextStep(m.id);
    expect(s1.step).toBeTruthy();
    missions.completeStep(m.id, s1.step!.id, "Found 2 notes");

    const s2 = missions.nextStep(m.id);
    expect(s2.mission?.status).toBe("awaiting_approval");

    const all = events.list();
    expect(all.some((e) => e.category === "mission" && e.title.includes("Mission started"))).toBe(true);
    expect(all.some((e) => e.category === "approval" && e.outcome === "pending")).toBe(true);
  });

  it("suppresses proactive alerts during Privacy Mode, STOP, and quiet hours", () => {
    const events = new EventLogStore(memKV());
    const missions = new MissionStore(memKV(), { eventLog: events });
    const m = missions.create("Send reminder", [{ title: "Send SMS", readOnly: false }]);
    missions.nextStep(m.id); // awaiting_approval

    const daytime = new Date("2026-12-30T14:00:00");
    const nighttime = new Date("2026-12-30T23:30:00");
    const gate = new ProactiveGate();

    const stopped = runProactiveTick({ missions, events, gate, privacyMode: false, stopped: true, now: daytime });
    expect(stopped.surfaced).toHaveLength(0);
    expect(stopped.suppressedReason).toContain("Stopped");

    const priv = runProactiveTick({ missions, events, gate, privacyMode: true, now: daytime });
    expect(priv.surfaced).toHaveLength(0);
    expect(priv.suppressedReason).toContain("Privacy");

    const quiet = runProactiveTick({
      missions,
      events,
      gate,
      privacyMode: false,
      config: DEFAULT_PROACTIVE_CONFIG,
      now: nighttime,
    });
    expect(quiet.surfaced).toHaveLength(0);

    const active = runProactiveTick({
      missions,
      events,
      gate,
      privacyMode: false,
      config: DEFAULT_PROACTIVE_CONFIG,
      now: daytime,
    });
    expect(active.surfaced.length).toBeGreaterThanOrEqual(1);

    // Immediate second tick must deduplicate via cooldown.
    const dup = runProactiveTick({
      missions,
      events,
      gate,
      privacyMode: false,
      config: DEFAULT_PROACTIVE_CONFIG,
      now: new Date(daytime.getTime() + 5_000),
    });
    expect(dup.surfaced).toHaveLength(0);
  });

  it("respects muted topics in ProactiveScheduler", () => {
    const events = new EventLogStore(memKV());
    const missions = new MissionStore(memKV(), { eventLog: events });
    const m = missions.create("Muted check", [{ title: "Write file", readOnly: false }]);
    missions.nextStep(m.id);

    const res = runProactiveTick({
      missions,
      events,
      gate: new ProactiveGate(),
      privacyMode: false,
      config: { ...DEFAULT_PROACTIVE_CONFIG, mutedTopics: ["mission"] },
      now: new Date("2026-12-30T14:00:00"),
    });
    expect(res.surfaced).toHaveLength(0);
  });
});

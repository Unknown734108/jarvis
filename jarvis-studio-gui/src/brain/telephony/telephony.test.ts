import { describe, expect, it } from "vitest";
import { EventLogStore } from "../eventLog";
import { MissionStore } from "../missions";
import type { KV } from "../memory/store";
import { evaluateCallDecision } from "./autonomousPolicy";
import { buildPersonalBriefing } from "./briefing";
import { TelephonyClient } from "./client";
import { DEFAULT_TELEPHONY_PREFS } from "./types";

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

describe("Phase 4 Telephony Client, Autonomous Policy & Briefing", () => {
  it("never places autonomous calls without opt-in, and enforces LOW/NORMAL/quiet hours/caps/dedupe/Privacy", () => {
    const day = new Date("2026-12-30T14:00:00").getTime();
    const night = new Date("2026-12-30T23:30:00").getTime();
    const basePrefs = { ...DEFAULT_TELEPHONY_PREFS, outboundEnabled: true, autonomousOptIn: false };

    // Opt-in disabled -> NOTIFY only
    expect(
      evaluateCallDecision(
        { dedupeKey: "k1", title: "Alert", severity: "CRITICAL", recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: day },
        basePrefs,
      ).disposition,
    ).toBe("NOTIFY");

    const optIn = { ...basePrefs, autonomousOptIn: true, minAutonomousSeverity: "HIGH" as const };
    expect(
      evaluateCallDecision(
        { dedupeKey: "k2", title: "Low", severity: "LOW", recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: day },
        optIn,
      ).disposition,
    ).toBe("SUPPRESS");
    expect(
      evaluateCallDecision(
        { dedupeKey: "k3", title: "Norm", severity: "NORMAL", recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: day },
        optIn,
      ).disposition,
    ).toBe("NOTIFY");
    expect(
      evaluateCallDecision(
        { dedupeKey: "k4", title: "High night", severity: "HIGH", recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: night },
        optIn,
      ).disposition,
    ).toBe("NOTIFY");
    expect(
      evaluateCallDecision(
        { dedupeKey: "k5", title: "Crit night", severity: "CRITICAL", recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: night },
        optIn,
      ).eligible,
    ).toBe(true);
    expect(
      evaluateCallDecision(
        { dedupeKey: "k6", title: "Priv", severity: "CRITICAL", privacyMode: true, recentCallTimestampsMs: [], recentDedupeKeys: new Map(), nowMs: day },
        optIn,
      ).disposition,
    ).toBe("SUPPRESS");
    expect(
      evaluateCallDecision(
        { dedupeKey: "k7", title: "Dup", severity: "CRITICAL", recentCallTimestampsMs: [], recentDedupeKeys: new Map([["k7", day - 10_000]]), nowMs: day },
        optIn,
      ).disposition,
    ).toBe("SUPPRESS");
    expect(
      evaluateCallDecision(
        { dedupeKey: "k8", title: "Cap", severity: "CRITICAL", recentCallTimestampsMs: [day - 60_000], recentDedupeKeys: new Map(), nowMs: day },
        { ...optIn, maxCallsPerHour: 1 },
      ).disposition,
    ).toBe("NOTIFY");
  });

  it("builds honest briefings strictly from real missions, events, and reminders", () => {
    const events = new EventLogStore(memKV());
    const missions = new MissionStore(memKV(), { eventLog: events });

    const empty = buildPersonalBriefing({ missions, events, reminders: [] });
    expect(empty.hasUpdates).toBe(false);
    expect(empty.spokenText).toContain("no pending approvals");

    const m = missions.create("Prepare report", [{ title: "Delete old copy", readOnly: false }]);
    missions.nextStep(m.id);
    const full = buildPersonalBriefing({
      missions,
      events,
      reminders: [{ title: "Dentist", dueAtMs: Date.now() + 60_000 }],
      language: "hinglish",
    });
    expect(full.hasUpdates).toBe(true);
    expect(full.pendingApprovals).toBe(1);
    expect(full.spokenText).toContain("Namaste boss");
    expect(full.spokenText).toContain("Prepare report");
    expect(full.spokenText).toContain("Dentist");
  });

  it("fails honestly when backend is unconfigured, records EventLog, and executes Emergency STOP", async () => {
    const events = new EventLogStore(memKV());
    const client = new TelephonyClient({ kv: memKV(), eventLog: events });
    client.savePrefs({ outboundEnabled: true, registeredNumberMasked: "+91 •••••• 3210" });

    const fail = await client.requestCall({
      authToken: "",
      purpose: "Call me now",
      triggerSource: "user",
      userRequested: true,
      privacyMode: false,
    });
    expect(fail.ok).toBe(false);
    expect(fail.call?.state).toBe("FAILED");
    expect(events.list().some((e) => e.title.includes("unconfigured"))).toBe(true);

    const stop = await client.emergencyStop();
    expect(stop.ok).toBe(true);
    expect(client.getPrefs().outboundEnabled).toBe(false);
    expect(client.getPrefs().autonomousOptIn).toBe(false);
    expect(events.list().some((e) => e.title.includes("Emergency STOP"))).toBe(true);
  });
});

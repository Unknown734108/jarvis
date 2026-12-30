/**
 * ASTRA Track 8 — Proactive Tick Scheduler.
 *
 * Evaluates genuine pending state (mission approvals awaiting user consent,
 * recent failed events, and overdue reminders) through `ProactiveGate`.
 * Strictly enforces:
 *   - Quiet hours (including midnight wrap)
 *   - Per-key deduplication & global cooldown
 *   - Muted topics
 *   - Emergency Privacy Mode suppression
 *   - Explicit user STOP suppression
 * Never polls aggressively — callers schedule gentle foreground ticks (e.g. 60s).
 */

import { sharedEventLog, type EventLogStore } from "./eventLog";
import { sharedMissionStore, type MissionStore } from "./missions";
import {
  loadProactiveConfig,
  ProactiveGate,
  type ProactiveCandidate,
  type ProactiveConfig,
} from "./proactive";
import { isPrivacyModeActive } from "./safety";

export interface ProactiveAlert {
  key: string;
  topic: string;
  title: string;
  rationale: string;
  ts: number;
}

export interface ProactiveTickDeps {
  missions?: MissionStore;
  events?: EventLogStore;
  config?: ProactiveConfig;
  gate?: ProactiveGate;
  privacyMode?: boolean;
  stopped?: boolean;
  now?: Date;
  onAlert?: (alert: ProactiveAlert) => void;
}

export function collectProactiveCandidates(
  deps: Pick<ProactiveTickDeps, "missions" | "events" | "now">,
): ProactiveCandidate[] {
  const nowMs = (deps.now ?? new Date()).getTime();
  const missions = (deps.missions ?? sharedMissionStore).list();
  const events = (deps.events ?? sharedEventLog).list({
    sinceMs: nowMs - 24 * 60 * 60_000,
    limit: 50,
  });

  const out: ProactiveCandidate[] = [];
  for (const m of missions) {
    if (m.status === "awaiting_approval") {
      out.push({
        key: `mission_approval:${m.id}`,
        topic: "mission",
        title: `Approval needed: ${m.goal}`,
        relevance: 0.9,
        urgent: false,
        rationale: "A read-only mission paused before a state-changing step.",
      });
    } else if (m.status === "interrupted") {
      out.push({
        key: `mission_interrupted:${m.id}`,
        topic: "mission",
        title: `Interrupted mission: ${m.goal}`,
        relevance: 0.72,
        rationale: "A mission was running when the app restarted.",
      });
    }
  }

  const latestFailed = events.find((e) => e.outcome === "failed");
  if (latestFailed) {
    out.push({
      key: `failed_event:${latestFailed.id}`,
      topic: latestFailed.category,
      title: `Action failed: ${latestFailed.title}`,
      relevance: 0.75,
      rationale: latestFailed.detail || "A recent operation failed and may need attention.",
    });
  }

  return out;
}

export function runProactiveTick(deps: ProactiveTickDeps = {}): {
  suppressedReason?: string;
  surfaced: ProactiveAlert[];
  evaluated: number;
} {
  if (deps.stopped) {
    return { suppressedReason: "Stopped by user.", surfaced: [], evaluated: 0 };
  }
  const privacy = deps.privacyMode ?? isPrivacyModeActive();
  if (privacy) {
    return {
      suppressedReason: "Emergency Privacy Mode is active.",
      surfaced: [],
      evaluated: 0,
    };
  }
  const cfg = deps.config ?? loadProactiveConfig();
  const gate = deps.gate ?? sharedProactiveGate;
  const now = deps.now ?? new Date();
  const candidates = collectProactiveCandidates({
    missions: deps.missions,
    events: deps.events,
    now,
  });

  const surfaced: ProactiveAlert[] = [];
  for (const c of candidates) {
    const decision = gate.evaluate(c, cfg, now);
    if (decision.surface) {
      const alert: ProactiveAlert = {
        key: c.key,
        topic: c.topic,
        title: c.title,
        rationale: decision.why,
        ts: now.getTime(),
      };
      surfaced.push(alert);
      deps.onAlert?.(alert);
    }
  }
  return { surfaced, evaluated: candidates.length };
}

export const sharedProactiveGate = new ProactiveGate();

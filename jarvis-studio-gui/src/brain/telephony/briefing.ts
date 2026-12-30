/**
 * ASTRA Phase 4 — Honest Personal Briefing Builder.
 *
 * Composes spoken call briefings strictly from actual persisted ASTRA state:
 *   - MissionStore (active, awaiting_approval, interrupted, completed)
 *   - EventLogStore (recent failures, approvals, completed items)
 *   - Supplied reminders / calendar items
 * Never fabricates meetings, tasks, weather, or progress.
 */

import { sharedEventLog, type EventLogStore } from "../eventLog";
import { sharedMissionStore, type MissionStore } from "../missions";

export interface BriefingInput {
  missions?: MissionStore;
  events?: EventLogStore;
  reminders?: Array<{ title: string; dueAtMs: number }>;
  facts?: string[];
  sinceMs?: number;
  language?: "en" | "hi" | "hinglish";
  nowMs?: number;
}

export interface BriefingResult {
  spokenText: string;
  pendingApprovals: number;
  interruptedMissions: number;
  failedEvents: number;
  upcomingReminders: number;
  hasUpdates: boolean;
}

export function buildPersonalBriefing(input: BriefingInput = {}): BriefingResult {
  const nowMs = input.nowMs ?? Date.now();
  const sinceMs = input.sinceMs ?? nowMs - 24 * 60 * 60_000;
  const missions = (input.missions ?? sharedMissionStore).list();
  const events = (input.events ?? sharedEventLog).list({ sinceMs, limit: 60 });
  const reminders = (input.reminders ?? []).filter((r) => r.dueAtMs >= nowMs - 10 * 60_000);

  const pendingApprovals = missions.filter((m) => m.status === "awaiting_approval");
  const interruptedMissions = missions.filter((m) => m.status === "interrupted");
  const completedMissions = missions.filter((m) => m.status === "completed" && m.updatedAt >= sinceMs);
  const failedEvents = events.filter((e) => e.outcome === "failed");

  const lines: string[] = [];
  const lang = input.language ?? "en";

  if (lang === "hinglish") {
    lines.push("Namaste boss, yeh raha aapka ASTRA briefing.");
  } else if (lang === "hi") {
    lines.push("नमस्ते बॉस, यह आपका ASTRA ब्रीफिंग है।");
  } else {
    lines.push("Hello boss, here is your ASTRA briefing.");
  }

  if (pendingApprovals.length > 0) {
    lines.push(
      `${pendingApprovals.length} mission(s) are waiting for your approval: ${pendingApprovals.map((m) => m.goal).slice(0, 3).join(", ")}.`,
    );
  }
  if (interruptedMissions.length > 0) {
    lines.push(
      `${interruptedMissions.length} mission(s) were interrupted and need review: ${interruptedMissions.map((m) => m.goal).slice(0, 2).join(", ")}.`,
    );
  }
  if (failedEvents.length > 0) {
    lines.push(`${failedEvents.length} recent action(s) failed: ${failedEvents[0].title}.`);
  }
  if (completedMissions.length > 0) {
    lines.push(`${completedMissions.length} mission(s) completed in the last 24 hours.`);
  }
  if (reminders.length > 0) {
    lines.push(
      `Upcoming reminders: ${reminders.slice(0, 3).map((r) => r.title).join(", ")}.`,
    );
  }
  if (input.facts?.length) {
    lines.push(`Relevant context: ${input.facts.slice(0, 2).join("; ")}.`);
  }

  const hasUpdates =
    pendingApprovals.length > 0 ||
    interruptedMissions.length > 0 ||
    failedEvents.length > 0 ||
    completedMissions.length > 0 ||
    reminders.length > 0;

  if (!hasUpdates) {
    lines.push(
      lang === "hi"
        ? "पिछले 24 घंटों में कोई नया लंबित कार्य या त्रुटि नहीं है।"
        : "There are no pending approvals, failed actions, or upcoming reminders in the last 24 hours.",
    );
  }

  return {
    spokenText: lines.join(" "),
    pendingApprovals: pendingApprovals.length,
    interruptedMissions: interruptedMissions.length,
    failedEvents: failedEvents.length,
    upcomingReminders: reminders.length,
    hasUpdates,
  };
}

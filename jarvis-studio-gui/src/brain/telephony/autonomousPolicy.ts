/**
 * ASTRA Phase 4 — Autonomous Call Decision Engine.
 *
 * Strictly separates events that deserve a notification vs. a real telephone call.
 * AI-generated urgency alone NEVER bypasses opt-in, quiet hours, Privacy Mode,
 * emergency halt, hourly/daily call caps, or deduplication.
 */

import { isInQuietHours } from "../proactive";
import type { CallSeverity, TelephonyPreferences } from "./types";

export interface CallDecisionInput {
  dedupeKey: string;
  title: string;
  severity: CallSeverity;
  acknowledged?: boolean;
  userRequested?: boolean;
  emergencyHalted?: boolean;
  privacyMode?: boolean;
  recentCallTimestampsMs: number[];
  recentDedupeKeys: Map<string, number>;
  nowMs?: number;
}

export interface CallDecision {
  eligible: boolean;
  disposition: "CALL" | "NOTIFY" | "SUPPRESS";
  reason: string;
}

export function evaluateCallDecision(
  input: CallDecisionInput,
  prefs: TelephonyPreferences,
): CallDecision {
  const nowMs = input.nowMs ?? Date.now();
  const nowDate = new Date(nowMs);

  if (input.emergencyHalted) {
    return { eligible: false, disposition: "SUPPRESS", reason: "Emergency calling STOP is active." };
  }
  if (input.privacyMode) {
    return { eligible: false, disposition: "SUPPRESS", reason: "Emergency Privacy Mode is active." };
  }
  if (!prefs.outboundEnabled) {
    return { eligible: false, disposition: "NOTIFY", reason: "Outbound calling is disabled in Direct Connect preferences." };
  }
  if (input.acknowledged) {
    return { eligible: false, disposition: "SUPPRESS", reason: "Event already acknowledged by user." };
  }

  // Explicit user requests bypass autonomous opt-in & quiet hours (still subject to STOP/Privacy/caps).
  if (input.userRequested) {
    return { eligible: true, disposition: "CALL", reason: "Explicitly requested by user." };
  }

  if (!prefs.autonomousOptIn) {
    return { eligible: false, disposition: "NOTIFY", reason: "Autonomous calling is opt-in and currently turned off." };
  }
  if (input.severity === "LOW") {
    return { eligible: false, disposition: "SUPPRESS", reason: "LOW severity events never initiate calls." };
  }
  if (input.severity === "NORMAL") {
    return { eligible: false, disposition: "NOTIFY", reason: "NORMAL severity events route to notifications or briefings." };
  }

  const minRank = prefs.minAutonomousSeverity === "HIGH" ? 2 : 3;
  const rank = input.severity === "CRITICAL" ? 3 : 2;
  if (rank < minRank) {
    return {
      eligible: false,
      disposition: "NOTIFY",
      reason: `Severity ${input.severity} is below configured call threshold (${prefs.minAutonomousSeverity}).`,
    };
  }

  const prevKey = input.recentDedupeKeys.get(input.dedupeKey);
  if (prevKey !== undefined && nowMs - prevKey < prefs.cooldownMs) {
    return { eligible: false, disposition: "SUPPRESS", reason: "Duplicate event within cooldown window." };
  }

  const inQuiet = isInQuietHours(
    {
      enabled: true,
      quietStart: prefs.quietStartHhMm,
      quietEnd: prefs.quietEndHhMm,
      cooldownMs: prefs.cooldownMs,
      minRelevance: 0.5,
      mutedTopics: [],
    },
    nowDate,
  );
  if (inQuiet && input.severity !== "CRITICAL") {
    return { eligible: false, disposition: "NOTIFY", reason: `Held from calling during quiet hours (${prefs.quietStartHhMm}–${prefs.quietEndHhMm}).` };
  }

  const hourAgo = nowMs - 60 * 60_000;
  const dayAgo = nowMs - 24 * 60 * 60_000;
  if (input.recentCallTimestampsMs.filter((t) => t >= hourAgo).length >= prefs.maxCallsPerHour) {
    return { eligible: false, disposition: "NOTIFY", reason: "Hourly autonomous call limit reached." };
  }
  if (input.recentCallTimestampsMs.filter((t) => t >= dayAgo).length >= prefs.maxCallsPerDay) {
    return { eligible: false, disposition: "NOTIFY", reason: "Daily autonomous call limit reached." };
  }

  return {
    eligible: true,
    disposition: "CALL",
    reason: `Severity ${input.severity} approved under opt-in autonomous calling rules.`,
  };
}

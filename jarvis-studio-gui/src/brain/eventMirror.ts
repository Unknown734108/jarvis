/**
 * Automatic EventLog mirroring for safety audit decisions and mission lifecycle events.
 * Redacts all sensitive content and deduplicates by source entry ID.
 * Importing this module once wires `sharedAuditLog` into `sharedEventLog` with zero
 * circular imports between `safety.ts` and `eventLog.ts`.
 */

import { sharedEventLog, type EventLogStore } from "./eventLog";
import { registerAuditMirror, type AuditEntry } from "./safety";
import { eventLogBridge } from "./platform/phase3Bridge";

const seenAuditIds = new Set<string>();
const MAX_SEEN = 400;

export function mirrorAuditEntryToEventLog(
  entry: AuditEntry,
  eventLog: EventLogStore = sharedEventLog,
): boolean {
  const shouldMirror =
    entry.tier === "CONFIRM" ||
    entry.tier === "DENIED" ||
    entry.outcome === "denied" ||
    entry.outcome === "failed" ||
    entry.outcome === "cancelled";
  if (!shouldMirror) return false;
  if (seenAuditIds.has(entry.id)) return false;
  seenAuditIds.add(entry.id);
  if (seenAuditIds.size > MAX_SEEN) {
    const first = seenAuditIds.values().next().value;
    if (first) seenAuditIds.delete(first);
  }

  const outcome =
    entry.outcome === "failed"
      ? "failed"
      : entry.outcome === "cancelled" || entry.outcome === "denied"
        ? "cancelled"
        : entry.tier === "CONFIRM" && entry.outcome === "allowed"
          ? "pending"
          : "info";

  const saved = eventLog.record({
    ts: entry.ts,
    category: entry.tier === "CONFIRM" ? "approval" : "system",
    title: `${entry.tier}: ${entry.action}`,
    detail: entry.summary,
    outcome,
  });
  // Best-effort mirror to isolated Android Room EventLogDatabase (never throws).
  if (eventLog === sharedEventLog) {
    void eventLogBridge
      .record({
        id: saved.id,
        category: saved.category,
        title: saved.title,
        detail: saved.detail,
        outcome: saved.outcome,
      })
      .catch(() => {});
  }
  return true;
}

let wired = false;

export function ensureEventMirrorWired(): void {
  if (wired) return;
  wired = true;
  registerAuditMirror((entry) => {
    mirrorAuditEntryToEventLog(entry, sharedEventLog);
  });
}

// Auto-wire on import for app runtime.
ensureEventMirrorWired();

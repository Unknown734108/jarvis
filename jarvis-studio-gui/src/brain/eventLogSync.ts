/**
 * Unified EventLog writer: persists redacted events to `sharedEventLog` (instant UI)
 * AND mirrors them safely to Android's isolated Room `EventLogDatabase` via
 * `eventLogBridge.record()`.
 *
 * Guarantees:
 *   - Redacts sensitive values (delegated to `EventLogStore.record`).
 *   - Deduplicates bursts within a short window (`dedupeKey`).
 *   - Never throws if the native bridge is unavailable (desktop/web/error).
 *   - Never stores full conversation contents.
 */

import { sharedEventLog, type EventCategory, type EventLogEntry, type EventLogStore } from "./eventLog";
import { eventLogBridge } from "./platform/phase3Bridge";

const recentKeys = new Map<string, number>();
const DEDUPE_WINDOW_MS = 5_000;
const MAX_KEYS = 200;

export interface RecordEventInput {
  category: EventCategory;
  title: string;
  detail: string;
  outcome: EventLogEntry["outcome"];
  ts?: number;
  dedupeKey?: string;
}

export interface RecordEventResult {
  recorded: boolean;
  entry?: EventLogEntry;
  nativeSynced: boolean;
}

export async function recordActivityEvent(
  input: RecordEventInput,
  opts?: {
    store?: EventLogStore;
    mirrorNative?: typeof eventLogBridge.record;
  },
): Promise<RecordEventResult> {
  const now = input.ts ?? Date.now();
  const dedupeKey = input.dedupeKey ?? `${input.category}|${input.outcome}|${input.title}`;
  const prev = recentKeys.get(dedupeKey);
  if (prev !== undefined && now - prev < DEDUPE_WINDOW_MS) {
    return { recorded: false, nativeSynced: false };
  }
  recentKeys.set(dedupeKey, now);
  if (recentKeys.size > MAX_KEYS) {
    const first = recentKeys.keys().next().value;
    if (first !== undefined) recentKeys.delete(first);
  }

  const store = opts?.store ?? sharedEventLog;
  const entry = store.record({
    ts: now,
    category: input.category,
    title: input.title,
    detail: input.detail,
    outcome: input.outcome,
  });

  const mirror = opts?.mirrorNative ?? eventLogBridge.record;
  let nativeSynced = false;
  try {
    const res = await mirror({
      id: entry.id,
      category: entry.category,
      title: entry.title,
      detail: entry.detail,
      outcome: entry.outcome,
    });
    nativeSynced = res?.ok === true;
  } catch {
    nativeSynced = false;
  }
  return { recorded: true, entry, nativeSynced };
}

export function resetEventLogSyncDedupe(): void {
  recentKeys.clear();
}

/**
 * ASTRA Track 7 — Persistent EventLog ("What Did I Miss?") & Smart Notifications.
 * Stores redacted, retention-bounded timeline events for tasks, missions,
 * approvals, reminders, system events, and opted-in notifications.
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";
import { redactSensitiveText } from "./safety";

export type EventCategory = "task" | "mission" | "approval" | "reminder" | "system" | "notification";

export interface EventLogEntry {
  id: string;
  ts: number;
  category: EventCategory;
  title: string;
  detail: string;
  outcome: "succeeded" | "failed" | "pending" | "cancelled" | "info";
}

const STORAGE_KEY = "jarvis.astra.event_log.v1";
const MAX_ENTRIES = 500;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;

export class EventLogStore {
  private kv: KV;

  constructor(kv?: KV) {
    this.kv = kv ?? makeKV();
  }

  record(entry: Omit<EventLogEntry, "id" | "ts"> & { ts?: number }): EventLogEntry {
    const now = entry.ts ?? Date.now();
    const clean: EventLogEntry = {
      id: `evt_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      ts: now,
      category: entry.category,
      title: redactSensitiveText(entry.title).slice(0, 100),
      detail: redactSensitiveText(entry.detail).slice(0, 280),
      outcome: entry.outcome,
    };
    const cutoff = now - RETENTION_MS;
    const next = [clean, ...this.readAll().filter((e) => e.ts >= cutoff)].slice(0, MAX_ENTRIES);
    writeJson(this.kv, STORAGE_KEY, next);
    return clean;
  }

  list(opts?: { category?: EventCategory | "all"; query?: string; sinceMs?: number; limit?: number }): EventLogEntry[] {
    const cat = opts?.category && opts.category !== "all" ? opts.category : null;
    const q = (opts?.query ?? "").trim().toLowerCase();
    const since = opts?.sinceMs ?? 0;
    return this.readAll()
      .filter((e) => (!cat || e.category === cat) && e.ts >= since)
      .filter((e) => !q || `${e.title} ${e.detail} ${e.category}`.toLowerCase().includes(q))
      .slice(0, opts?.limit ?? 100);
  }

  /** Honest "What did I miss?" summary for events since `sinceMs`. */
  whatDidIMiss(sinceMs: number): string {
    const recent = this.list({ sinceMs, limit: MAX_ENTRIES });
    if (recent.length === 0) return "Nothing missed in this period.";
    const counts = new Map<EventCategory, number>();
    let failed = 0;
    let pending = 0;
    for (const e of recent) {
      counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
      if (e.outcome === "failed") failed += 1;
      if (e.category === "approval" && e.outcome === "pending") pending += 1;
    }
    const parts = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `${n} ${c}(s)`)
      .join(", ");
    const notes: string[] = [];
    if (pending > 0) notes.push(`${pending} awaiting approval`);
    if (failed > 0) notes.push(`${failed} failed`);
    return `${recent.length} event(s): ${parts}${notes.length ? ` (${notes.join(", ")}).` : "."}`;
  }

  delete(id: string): void {
    writeJson(
      this.kv,
      STORAGE_KEY,
      this.readAll().filter((e) => e.id !== id),
    );
  }

  clear(): void {
    this.kv.remove(STORAGE_KEY);
  }

  private readAll(): EventLogEntry[] {
    const raw = readJson<unknown>(this.kv, STORAGE_KEY, []);
    return Array.isArray(raw) ? (raw as EventLogEntry[]) : [];
  }
}

export const sharedEventLog = new EventLogStore();

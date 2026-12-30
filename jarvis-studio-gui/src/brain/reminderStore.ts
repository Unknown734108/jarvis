/**
 * Unified ASTRA Reminder Store synced with Android `reminderAlarmsBridge` (`AlarmManager`).
 *
 * Truthful state model:
 *   - "saved": stored locally only (e.g. non-Android preview or not yet synced).
 *   - "scheduling": waiting for native Android AlarmManager response.
 *   - "scheduled": native layer explicitly confirmed `ok: true && scheduled: true`.
 *   - "failed": native layer rejected/failed or OS refused scheduling.
 *   - "cancelled": cancelled locally and removed from native scheduler.
 *
 * Never marks a reminder "scheduled" without native confirmation!
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";
import { reminderAlarmsBridge } from "./platform/phase3Bridge";
import { recordActivityEvent } from "./eventLogSync";

export type ReminderStatus = "saved" | "scheduling" | "scheduled" | "failed" | "cancelled";

export interface AstraReminder {
  id: string;
  label: string;
  triggerAtMs: number;
  recurringDaily: boolean;
  status: ReminderStatus;
  exact?: boolean;
  notificationsEnabled?: boolean;
  lastError?: string;
  updatedAt: number;
}

const STORAGE_KEY = "jarvis.astra.reminders.v1";

export interface ReminderBridgeLike {
  upsert: typeof reminderAlarmsBridge.upsert;
  remove: typeof reminderAlarmsBridge.remove;
  list: typeof reminderAlarmsBridge.list;
}

export class ReminderStore {
  private kv: KV;
  private bridge: ReminderBridgeLike;
  private logEvent: typeof recordActivityEvent;

  constructor(opts?: {
    kv?: KV;
    bridge?: ReminderBridgeLike;
    logEvent?: typeof recordActivityEvent;
  }) {
    this.kv = opts?.kv ?? makeKV();
    this.bridge = opts?.bridge ?? reminderAlarmsBridge;
    this.logEvent = opts?.logEvent ?? recordActivityEvent;
  }

  list(opts?: { includeCancelled?: boolean }): AstraReminder[] {
    const all = this.readAll().sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    return opts?.includeCancelled ? all : all.filter((r) => r.status !== "cancelled");
  }

  upcoming(nowMs = Date.now(), limit = 5): AstraReminder[] {
    return this.list()
      .filter((r) => r.triggerAtMs > nowMs || r.recurringDaily)
      .slice(0, limit);
  }

  async create(input: {
    label: string;
    triggerAtMs: number;
    recurringDaily?: boolean;
    id?: string;
  }): Promise<AstraReminder> {
    const cleanLabel = input.label.trim().slice(0, 160);
    if (!cleanLabel) throw new Error("Reminder label is required.");
    if (!Number.isFinite(input.triggerAtMs) || input.triggerAtMs <= 0) {
      throw new Error("A valid reminder time is required.");
    }
    const id = input.id?.trim() || `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const draft: AstraReminder = {
      id,
      label: cleanLabel,
      triggerAtMs: Math.round(input.triggerAtMs),
      recurringDaily: Boolean(input.recurringDaily),
      status: "scheduling",
      updatedAt: Date.now(),
    };
    this.saveOne(draft);
    return this.syncUpsert(draft, "created");
  }

  async update(
    id: string,
    patch: { label?: string; triggerAtMs?: number; recurringDaily?: boolean },
  ): Promise<AstraReminder> {
    const existing = this.readAll().find((r) => r.id === id);
    if (!existing) throw new Error("Reminder not found.");
    const next: AstraReminder = {
      ...existing,
      label: patch.label !== undefined ? patch.label.trim().slice(0, 160) : existing.label,
      triggerAtMs: patch.triggerAtMs !== undefined ? Math.round(patch.triggerAtMs) : existing.triggerAtMs,
      recurringDaily: patch.recurringDaily !== undefined ? Boolean(patch.recurringDaily) : existing.recurringDaily,
      status: "scheduling",
      lastError: undefined,
      updatedAt: Date.now(),
    };
    if (!next.label) throw new Error("Reminder label cannot be empty.");
    if (!Number.isFinite(next.triggerAtMs) || next.triggerAtMs <= 0) {
      throw new Error("A valid reminder time is required.");
    }
    this.saveOne(next);
    return this.syncUpsert(next, "updated");
  }

  async cancel(id: string): Promise<AstraReminder | null> {
    const existing = this.readAll().find((r) => r.id === id);
    if (!existing) return null;
    let bridgeNote: string | undefined;
    try {
      const res = await this.bridge.remove(id);
      if (!res.ok && res.code !== "not_on_device") {
        bridgeNote = res.summary || "Native alarm removal failed.";
      }
    } catch (err) {
      bridgeNote = err instanceof Error ? err.message : String(err);
    }
    const cancelled: AstraReminder = {
      ...existing,
      status: "cancelled",
      lastError: bridgeNote,
      updatedAt: Date.now(),
    };
    this.saveOne(cancelled);
    void this.logEvent({
      category: "reminder",
      title: `Reminder cancelled: ${existing.label.slice(0, 60)}`,
      detail: bridgeNote ? `Cancelled locally (${bridgeNote}).` : "Cancelled locally and removed from Android scheduler.",
      outcome: "cancelled",
      dedupeKey: `rem_cancel_${id}`,
    });
    return cancelled;
  }

  /** Reconcile local reminders with native persisted ReminderAlarms. */
  async reconcile(): Promise<{ ok: boolean; syncedCount: number; note: string }> {
    try {
      const res = await this.bridge.list();
      if (!res.ok) {
        return {
          ok: false,
          syncedCount: 0,
          note: res.code === "not_on_device" ? "In-app storage only (not running on Android)." : res.summary || "Native reminders unavailable.",
        };
      }
      const nativeIds = new Set((res.items ?? []).map((i) => i.id));
      const all = this.readAll();
      let changed = false;
      const merged = all.map((r) => {
        if (r.status === "scheduled" && !nativeIds.has(r.id) && r.triggerAtMs > Date.now()) {
          changed = true;
          return { ...r, status: "saved" as const, lastError: "Missing from native scheduler; tap edit to re-arm.", updatedAt: Date.now() };
        }
        return r;
      });
      if (changed) writeJson(this.kv, STORAGE_KEY, merged);
      return { ok: true, syncedCount: nativeIds.size, note: `Synced with ${nativeIds.size} Android reminder(s).` };
    } catch (err) {
      return { ok: false, syncedCount: 0, note: err instanceof Error ? err.message : String(err) };
    }
  }

  private async syncUpsert(entry: AstraReminder, verb: "created" | "updated"): Promise<AstraReminder> {
    let final: AstraReminder;
    try {
      const res = await this.bridge.upsert({
        id: entry.id,
        label: entry.label,
        triggerAtMs: entry.triggerAtMs,
        recurringDaily: entry.recurringDaily,
      });
      if (res.ok && res.scheduled === true) {
        final = {
          ...entry,
          status: "scheduled",
          exact: res.exact === true,
          notificationsEnabled: res.notifications !== false,
          lastError: typeof res.error === "string" ? res.error : undefined,
          updatedAt: Date.now(),
        };
      } else if (res.code === "not_on_device") {
        final = {
          ...entry,
          status: "saved",
          lastError: "Saved in app only — Android AlarmManager unavailable here.",
          updatedAt: Date.now(),
        };
      } else if (res.ok && res.scheduled === false) {
        final = {
          ...entry,
          status: "failed",
          lastError: res.summary || "Native alarm was saved but could not be scheduled with Android.",
          updatedAt: Date.now(),
        };
      } else {
        final = {
          ...entry,
          status: "failed",
          lastError: res.summary || "Failed to schedule reminder with Android.",
          updatedAt: Date.now(),
        };
      }
    } catch (err) {
      final = {
        ...entry,
        status: "failed",
        lastError: err instanceof Error ? err.message : String(err),
        updatedAt: Date.now(),
      };
    }
    this.saveOne(final);
    void this.logEvent({
      category: "reminder",
      title: `Reminder ${verb}: ${final.label.slice(0, 60)}`,
      detail: `${new Date(final.triggerAtMs).toLocaleString()} · ${final.status}${final.lastError ? ` (${final.lastError})` : ""}`,
      outcome: final.status === "scheduled" ? "succeeded" : final.status === "failed" ? "failed" : "info",
      dedupeKey: `rem_${verb}_${final.id}_${final.updatedAt}`,
    });
    return final;
  }

  private saveOne(entry: AstraReminder): void {
    const rest = this.readAll().filter((r) => r.id !== entry.id);
    writeJson(this.kv, STORAGE_KEY, [entry, ...rest].slice(0, 200));
  }

  private readAll(): AstraReminder[] {
    const raw = readJson<unknown>(this.kv, STORAGE_KEY, []);
    return Array.isArray(raw) ? (raw as AstraReminder[]) : [];
  }
}

export const sharedReminderStore = new ReminderStore();

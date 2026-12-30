/**
 * ASTRA Phase 4 — Direct Connect Telephony Client & Persistent Call History Store.
 *
 * Security invariants:
 *   - NEVER holds Exotel/Plivo/Twilio credentials on Android.
 *   - NEVER reports a call as succeeded without authenticated backend confirmation.
 *   - Mirrors every lifecycle event honestly into Phase 3 EventLogStore.
 *   - Stores masked numbers only — no raw transcripts or audio by default.
 */

import { sharedEventLog, type EventLogStore } from "../eventLog";
import { makeKV, readJson, writeJson, type KV } from "../memory/store";
import { isPrivacyModeActive } from "../safety";
import { evaluateCallDecision } from "./autonomousPolicy";
import {
  DEFAULT_TELEPHONY_PREFS,
  type BackendHealthStatus,
  type CallSeverity,
  type TelephonyCallRecord,
  type TelephonyPreferences,
} from "./types";

const PREFS_KEY = "jarvis.astra.telephony.prefs.v1";
const HISTORY_KEY = "jarvis.astra.telephony.history.v1";
const DEDUPE_KEY = "jarvis.astra.telephony.dedupe.v1";
const MAX_HISTORY = 120;

export class TelephonyClient {
  private kv: KV;
  private eventLog: EventLogStore;
  private fetchImpl: typeof fetch;
  private emergencyHalted = false;

  constructor(opts?: { kv?: KV; eventLog?: EventLogStore; fetchImpl?: typeof fetch }) {
    this.kv = opts?.kv ?? makeKV();
    this.eventLog = opts?.eventLog ?? sharedEventLog;
    this.fetchImpl = opts?.fetchImpl ?? fetch;
  }

  getPrefs(): TelephonyPreferences {
    const saved = readJson<Partial<TelephonyPreferences>>(this.kv, PREFS_KEY, {});
    return { ...DEFAULT_TELEPHONY_PREFS, ...saved };
  }

  savePrefs(patch: Partial<TelephonyPreferences>): TelephonyPreferences {
    const next = { ...this.getPrefs(), ...patch };
    writeJson(this.kv, PREFS_KEY, next);
    return next;
  }

  listHistory(): TelephonyCallRecord[] {
    const raw = readJson<unknown>(this.kv, HISTORY_KEY, []);
    return Array.isArray(raw) ? (raw as TelephonyCallRecord[]) : [];
  }

  private saveHistory(items: TelephonyCallRecord[]): void {
    writeJson(this.kv, HISTORY_KEY, items.slice(0, MAX_HISTORY));
  }

  private recordCallEvent(
    title: string,
    detail: string,
    outcome: "succeeded" | "failed" | "pending" | "cancelled" | "info",
  ): string {
    return this.eventLog.record({ category: "task", title, detail, outcome }).id;
  }

  private readDedupeMap(): Map<string, number> {
    const raw = readJson<Record<string, number>>(this.kv, DEDUPE_KEY, {});
    return new Map(Object.entries(raw || {}));
  }

  private saveDedupeKey(key: string, ts: number): void {
    const map = this.readDedupeMap();
    map.set(key, ts);
    const trimmed = Object.fromEntries(Array.from(map.entries()).slice(-100));
    writeJson(this.kv, DEDUPE_KEY, trimmed);
  }

  async checkHealth(): Promise<BackendHealthStatus> {
    const base = this.getPrefs().backendUrl.trim().replace(/\/+$/, "");
    if (!base) {
      return {
        reachable: false,
        provider: "exotel",
        providerConfigured: false,
        missingConfig: ["ASTRA_TELEPHONY_BACKEND_URL"],
        registeredNumberConfigured: false,
        emergencyHalted: this.emergencyHalted,
        error: "Telephony backend URL not configured.",
      };
    }
    try {
      const resp = await this.fetchImpl(`${base}/health`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const j = (await resp.json()) as Record<string, unknown>;
      return {
        reachable: true,
        provider: String(j.provider ?? "exotel"),
        providerConfigured: Boolean(j.providerConfigured),
        missingConfig: Array.isArray(j.missingConfig) ? (j.missingConfig as string[]) : [],
        registeredNumberConfigured: Boolean(j.registeredNumberConfigured),
        emergencyHalted: Boolean(j.emergencyHalted),
      };
    } catch (err) {
      return {
        reachable: false,
        provider: "exotel",
        providerConfigured: false,
        missingConfig: [],
        registeredNumberConfigured: false,
        emergencyHalted: this.emergencyHalted,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async requestCall(opts: {
    authToken: string;
    purpose: string;
    triggerSource: string;
    dedupeKey?: string;
    severity?: CallSeverity;
    userRequested?: boolean;
    autonomous?: boolean;
    privacyMode?: boolean;
    nowMs?: number;
  }): Promise<{ ok: boolean; reason: string; call?: TelephonyCallRecord }> {
    const nowMs = opts.nowMs ?? Date.now();
    const prefs = this.getPrefs();
    const history = this.listHistory();
    const decision = evaluateCallDecision(
      {
        dedupeKey: opts.dedupeKey ?? `${opts.triggerSource}:${opts.purpose.slice(0, 40)}`,
        title: opts.purpose,
        severity: opts.severity ?? (opts.userRequested ? "HIGH" : "NORMAL"),
        userRequested: opts.userRequested,
        emergencyHalted: this.emergencyHalted,
        privacyMode: opts.privacyMode ?? isPrivacyModeActive(this.kv),
        recentCallTimestampsMs: history.filter((c) => c.autonomous).map((c) => c.createdAt),
        recentDedupeKeys: this.readDedupeMap(),
        nowMs,
      },
      prefs,
    );

    if (!decision.eligible) {
      this.recordCallEvent(
        `Call blocked (${decision.disposition})`,
        `${opts.purpose} — ${decision.reason}`,
        "cancelled",
      );
      return { ok: false, reason: decision.reason };
    }

    const base = prefs.backendUrl.trim().replace(/\/+$/, "");
    if (!base || !opts.authToken.trim()) {
      const eventLogId = this.recordCallEvent(
        "Call failed: backend unconfigured",
        "Set your authenticated ASTRA telephony backend URL before placing calls.",
        "failed",
      );
      const failedRec: TelephonyCallRecord = {
        id: `local_${nowMs.toString(36)}`,
        toNumberMasked: prefs.registeredNumberMasked || "Unconfigured",
        triggerSource: opts.triggerSource,
        autonomous: Boolean(opts.autonomous),
        importance: opts.severity ?? "NORMAL",
        purpose: opts.purpose,
        state: "FAILED",
        provider: "exotel",
        retryCount: 0,
        maxRetries: prefs.maxRetries,
        failureReason: "backend_not_configured",
        createdAt: nowMs,
        endedAt: nowMs,
        durationSec: 0,
        eventLogId,
      };
      this.saveHistory([failedRec, ...history]);
      return { ok: false, reason: "Telephony backend URL or auth token is not configured.", call: failedRec };
    }

    try {
      const resp = await this.fetchImpl(`${base}/v1/calls`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.authToken.trim()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          explicitlyAuthorized: true,
          autonomous: Boolean(opts.autonomous),
          importance: opts.severity ?? "NORMAL",
          triggerSource: opts.triggerSource,
          purpose: opts.purpose,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        call?: TelephonyCallRecord;
      };
      if (!resp.ok || !json.ok || !json.call) {
        const msg = json.message || json.error || `HTTP ${resp.status}`;
        const eventLogId = this.recordCallEvent("Call failed", `${opts.purpose} — ${msg}`, "failed");
        if (json.call) {
          this.saveHistory([{ ...json.call, eventLogId }, ...history]);
        }
        return { ok: false, reason: msg, call: json.call };
      }
      if (opts.dedupeKey) this.saveDedupeKey(opts.dedupeKey, nowMs);
      const eventLogId = this.recordCallEvent(
        `Call initiated (${json.call.state})`,
        `${opts.purpose} via ${json.call.provider}.`,
        "pending",
      );
      const stored: TelephonyCallRecord = { ...json.call, eventLogId };
      this.saveHistory([stored, ...history]);
      return { ok: true, reason: "Call accepted by telephony provider.", call: stored };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.recordCallEvent("Call failed (network)", msg, "failed");
      return { ok: false, reason: msg };
    }
  }

  async emergencyStop(authToken = ""): Promise<{ ok: boolean; reason: string; cancelledLocal: number }> {
    this.emergencyHalted = true;
    const prefs = this.savePrefs({ autonomousOptIn: false, outboundEnabled: false });
    const history = this.listHistory();
    let cancelledLocal = 0;
    const now = Date.now();
    const next = history.map((c) => {
      if (!["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(c.state)) {
        cancelledLocal += 1;
        return { ...c, state: "CANCELLED" as const, failureReason: "emergency_stop", endedAt: now };
      }
      return c;
    });
    this.saveHistory(next);
    this.recordCallEvent(
      "Emergency STOP: telephony halted",
      `Outbound & autonomous calling disabled. ${cancelledLocal} local call(s) marked cancelled.`,
      "cancelled",
    );

    const base = prefs.backendUrl.trim().replace(/\/+$/, "");
    if (base && authToken.trim()) {
      try {
        await this.fetchImpl(`${base}/v1/emergency/stop`, {
          method: "POST",
          headers: { Authorization: `Bearer ${authToken.trim()}` },
        });
        return { ok: true, reason: "Halted locally and on backend.", cancelledLocal };
      } catch (err) {
        return {
          ok: true,
          reason: `Halted locally; backend unreachable (${err instanceof Error ? err.message : String(err)}).`,
          cancelledLocal,
        };
      }
    }
    return { ok: true, reason: "Halted locally.", cancelledLocal };
  }

  clearHistory(): void {
    this.kv.remove(HISTORY_KEY);
  }
}

export const sharedTelephonyClient = new TelephonyClient();

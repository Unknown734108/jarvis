/**
 * ASTRA Phase 4 — Atomic Persistent Call & Audit Store.
 * Stores masked numbers, 12-state lifecycle records, daily call limits,
 * and schedules. Never stores raw audio or transcripts by default.
 */

import fs from "node:fs";
import path from "node:path";
import { ACTIVE_STATES, assertTransition } from "./types.mjs";
import { maskPhoneNumber, redactSecrets } from "./security.mjs";

const DEFAULT_MAX_CALLS_PER_DAY = 10;
const DEFAULT_MAX_RETRIES = 2;

export class CallStore {
  constructor(filePath = null, opts = {}) {
    this.filePath = filePath;
    this.maxCallsPerDay = opts.maxCallsPerDay ?? DEFAULT_MAX_CALLS_PER_DAY;
    this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.state = { calls: {}, events: [], emergencyHalted: false };
    if (filePath) this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.calls) {
        this.state = {
          calls: parsed.calls,
          events: Array.isArray(parsed.events) ? parsed.events : [],
          emergencyHalted: Boolean(parsed.emergencyHalted),
        };
      }
    } catch {
      // Corrupted store resets safely instead of crashing server startup.
      this.state = { calls: {}, events: [], emergencyHalted: false };
    }
  }

  persist() {
    if (!this.filePath) return;
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  /** On backend restart, never leave terminated/orphan calls marked active. */
  recoverOnStartup(nowMs = Date.now()) {
    let recovered = 0;
    for (const c of Object.values(this.state.calls)) {
      if (ACTIVE_STATES.has(c.state)) {
        c.state = "FAILED";
        c.failureReason = "backend_restarted";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.pushEvent(c.id, "FAILED", "Marked failed after backend restart.", nowMs);
        recovered += 1;
      } else if (c.state === "SCHEDULED" && c.expiresAt && nowMs > c.expiresAt) {
        c.state = "EXPIRED";
        c.failureReason = "schedule_expired";
        c.updatedAt = nowMs;
        this.pushEvent(c.id, "EXPIRED", "Scheduled call expired while backend was offline.", nowMs);
        recovered += 1;
      }
    }
    if (recovered > 0) this.persist();
    return recovered;
  }

  callsCreatedToday(nowMs = Date.now()) {
    const dayKey = new Date(nowMs).toISOString().slice(0, 10);
    return Object.values(this.state.calls).filter(
      (c) => new Date(c.createdAt).toISOString().slice(0, 10) === dayKey && c.state !== "CANCELLED",
    ).length;
  }

  createCall({
    id,
    toNumber,
    triggerSource = "user",
    autonomous = false,
    importance = "NORMAL",
    purpose = "Personal call",
    scheduledFor = null,
    expiresAt = null,
    nowMs = Date.now(),
  }) {
    const initialState = scheduledFor && scheduledFor > nowMs ? "SCHEDULED" : "CREATED";
    const record = {
      id,
      toNumberMasked: maskPhoneNumber(toNumber),
      triggerSource: String(triggerSource).slice(0, 40),
      autonomous: Boolean(autonomous),
      importance,
      purpose: redactSecrets(purpose).slice(0, 200),
      state: initialState,
      provider: "exotel",
      providerCallSid: "",
      retryCount: 0,
      maxRetries: this.maxRetries,
      failureReason: "",
      createdAt: nowMs,
      scheduledFor: scheduledFor ?? null,
      expiresAt: expiresAt ?? (scheduledFor ? scheduledFor + 10 * 60_000 : nowMs + 10 * 60_000),
      initiatedAt: null,
      connectedAt: null,
      endedAt: null,
      durationSec: 0,
      updatedAt: nowMs,
    };
    this.state.calls[id] = record;
    this.pushEvent(id, initialState, `${autonomous ? "Autonomous" : "User"} call ${initialState.toLowerCase()}.`, nowMs);
    this.persist();
    return record;
  }

  transition(id, nextState, patch = {}, nowMs = Date.now()) {
    const c = this.state.calls[id];
    if (!c) {
      const err = new Error(`Call not found: ${id}`);
      err.code = "not_found";
      throw err;
    }
    assertTransition(c.state, nextState);
    c.state = nextState;
    c.updatedAt = nowMs;
    if (patch.providerCallSid) c.providerCallSid = String(patch.providerCallSid);
    if (patch.failureReason) c.failureReason = redactSecrets(patch.failureReason).slice(0, 200);
    if (typeof patch.retryCount === "number") c.retryCount = patch.retryCount;
    if (nextState === "INITIATING" && !c.initiatedAt) c.initiatedAt = nowMs;
    if (nextState === "CONNECTED" && !c.connectedAt) c.connectedAt = nowMs;
    if (["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(nextState)) {
      c.endedAt = nowMs;
      if (c.connectedAt) c.durationSec = Math.max(0, Math.round((nowMs - c.connectedAt) / 1000));
    }
    this.pushEvent(id, nextState, patch.detail || `Transitioned to ${nextState}.`, nowMs);
    this.persist();
    return c;
  }

  cancelAllActiveAndScheduled(nowMs = Date.now()) {
    this.state.emergencyHalted = true;
    const cancelledIds = [];
    for (const c of Object.values(this.state.calls)) {
      if (!["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(c.state)) {
        c.state = "CANCELLED";
        c.failureReason = "emergency_stop";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.pushEvent(c.id, "CANCELLED", "Cancelled by emergency STOP.", nowMs);
        cancelledIds.push(c.id);
      }
    }
    this.persist();
    return cancelledIds;
  }

  clearEmergencyHalt() {
    this.state.emergencyHalted = false;
    this.persist();
  }

  get(id) {
    return this.state.calls[id] ?? null;
  }

  list(limit = 50) {
    return Object.values(this.state.calls)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, Math.max(1, limit));
  }

  events(limit = 100) {
    return this.state.events.slice(0, Math.max(1, limit));
  }

  pushEvent(callId, state, detail, ts = Date.now()) {
    this.state.events.unshift({ callId, state, detail: redactSecrets(detail).slice(0, 200), ts });
    if (this.state.events.length > 500) this.state.events.length = 500;
  }
}

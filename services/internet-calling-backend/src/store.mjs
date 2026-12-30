/**
 * ASTRA Phase 5 — Atomic Persistent Device & Internet Call Store.
 * Handles process-restart recovery, missed call expiry, and duplicate suppression.
 */

import fs from "node:fs";
import path from "node:path";
import { ACTIVE_STATES, assertTransition, TERMINAL_STATES } from "./lifecycle.mjs";
import { redactText } from "./security.mjs";

export class InternetCallStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.state = {
      devices: {},
      calls: {},
      dedupeKeys: {},
      events: [],
      emergencyHalted: false,
    };
    if (filePath) this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (raw && typeof raw === "object") {
        this.state = {
          devices: raw.devices ?? {},
          calls: raw.calls ?? {},
          dedupeKeys: raw.dedupeKeys ?? {},
          events: Array.isArray(raw.events) ? raw.events : [],
          emergencyHalted: Boolean(raw.emergencyHalted),
        };
      }
    } catch {
      this.state = { devices: {}, calls: {}, dedupeKeys: {}, events: [], emergencyHalted: false };
    }
  }

  persist() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  recoverOnStartup(nowMs = Date.now()) {
    let changed = 0;
    for (const c of Object.values(this.state.calls)) {
      if (c.state === "ringing" && nowMs >= c.expiresAt) {
        c.state = "missed";
        c.endReason = "ring_timeout_during_restart";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.recordEvent(c.id, "missed", "Call expired while backend restarted.", nowMs);
        changed += 1;
      } else if (ACTIVE_STATES.has(c.state)) {
        c.state = "failed";
        c.endReason = "server_restarted";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.recordEvent(c.id, "failed", "Active call closed cleanly on server restart.", nowMs);
        changed += 1;
      }
    }
    if (changed > 0) this.persist();
    return changed;
  }

  registerDevice({ id, label, platform = "android", pushToken = "", nowMs = Date.now() }) {
    const dev = {
      id,
      label: redactText(label || "ASTRA Android").slice(0, 80),
      platform,
      pushToken: String(pushToken || "").slice(0, 512),
      active: true,
      registeredAt: nowMs,
      lastSeenAt: nowMs,
    };
    this.state.devices[id] = dev;
    this.persist();
    return dev;
  }

  removeDevice(id) {
    const existed = Boolean(this.state.devices[id]);
    delete this.state.devices[id];
    this.persist();
    return existed;
  }

  getDevice(id) {
    return this.state.devices[id] ?? null;
  }

  listDevices() {
    return Object.values(this.state.devices).map((d) => ({
      id: d.id,
      label: d.label,
      platform: d.platform,
      hasPushToken: Boolean(d.pushToken),
      active: d.active,
      lastSeenAt: d.lastSeenAt,
    }));
  }

  isDuplicate(dedupeKey, cooldownMs = 5 * 60_000, nowMs = Date.now()) {
    if (!dedupeKey) return false;
    const prev = this.state.dedupeKeys[dedupeKey];
    return typeof prev === "number" && nowMs - prev < cooldownMs;
  }

  createCall({
    id,
    roomName,
    deviceId,
    reason,
    severity = "HIGH",
    autonomous = false,
    dedupeKey = "",
    ttlMs = 45_000,
    nowMs = Date.now(),
  }) {
    const call = {
      id,
      roomName,
      deviceId,
      reason: redactText(reason || "ASTRA call").slice(0, 200),
      severity,
      autonomous: Boolean(autonomous),
      dedupeKey,
      state: "initiating",
      pushStatus: "pending",
      createdAt: nowMs,
      expiresAt: nowMs + ttlMs,
      connectedAt: null,
      endedAt: null,
      durationSec: 0,
      endReason: "",
      retryCount: 0,
      updatedAt: nowMs,
    };
    this.state.calls[id] = call;
    if (dedupeKey) this.state.dedupeKeys[dedupeKey] = nowMs;
    this.recordEvent(id, "initiating", `${autonomous ? "Autonomous" : "User"} internet call initiated.`, nowMs);
    this.persist();
    return call;
  }

  transition(id, nextState, patch = {}, nowMs = Date.now()) {
    const c = this.state.calls[id];
    if (!c) throw Object.assign(new Error(`Call not found: ${id}`), { code: "not_found" });
    assertTransition(c.state, nextState);
    c.state = nextState;
    c.updatedAt = nowMs;
    if (patch.pushStatus) c.pushStatus = patch.pushStatus;
    if (patch.endReason) c.endReason = redactText(patch.endReason).slice(0, 160);
    if (typeof patch.retryCount === "number") c.retryCount = patch.retryCount;
    if (nextState === "connected" && !c.connectedAt) c.connectedAt = nowMs;
    if (TERMINAL_STATES.has(nextState)) {
      c.endedAt = nowMs;
      if (c.connectedAt) c.durationSec = Math.max(0, Math.round((nowMs - c.connectedAt) / 1000));
    }
    this.recordEvent(id, nextState, patch.detail || `Call transitioned to ${nextState}.`, nowMs);
    this.persist();
    return c;
  }

  expireStaleRinging(nowMs = Date.now()) {
    let count = 0;
    for (const c of Object.values(this.state.calls)) {
      if (c.state === "ringing" && nowMs >= c.expiresAt) {
        c.state = "missed";
        c.endReason = "unanswered";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.recordEvent(c.id, "missed", "Incoming call was not answered before expiration.", nowMs);
        count += 1;
      }
    }
    if (count > 0) this.persist();
    return count;
  }

  emergencyStopAll(nowMs = Date.now()) {
    this.state.emergencyHalted = true;
    const cancelled = [];
    for (const c of Object.values(this.state.calls)) {
      if (!TERMINAL_STATES.has(c.state)) {
        c.state = "cancelled";
        c.endReason = "emergency_stop";
        c.endedAt = nowMs;
        c.updatedAt = nowMs;
        this.recordEvent(c.id, "cancelled", "Cancelled by Emergency STOP.", nowMs);
        cancelled.push(c.id);
      }
    }
    this.persist();
    return cancelled;
  }

  clearEmergencyStop() {
    this.state.emergencyHalted = false;
    this.persist();
  }

  getCall(id) {
    return this.state.calls[id] ?? null;
  }

  listCalls(limit = 50) {
    return Object.values(this.state.calls)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, Math.max(1, limit));
  }

  recordEvent(callId, state, detail, ts = Date.now()) {
    this.state.events.unshift({ callId, state, detail: redactText(detail).slice(0, 200), ts });
    if (this.state.events.length > 500) this.state.events.length = 500;
  }
}

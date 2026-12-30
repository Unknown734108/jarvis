/**
 * ASTRA Phase 5 — Canonical 11-state Internet AI Call Lifecycle.
 * Invariant: NEVER transitions to `connected` before real media/ICE confirmation,
 * and NEVER reverts a terminal state back to active.
 */

export const CALL_STATES = Object.freeze([
  "idle",
  "initiating",
  "ringing",
  "connecting",
  "connected",
  "declined",
  "missed",
  "cancelled",
  "reconnecting",
  "ended",
  "failed",
]);

export const TERMINAL_STATES = new Set(["declined", "missed", "cancelled", "ended", "failed"]);
export const ACTIVE_STATES = new Set(["initiating", "ringing", "connecting", "connected", "reconnecting"]);

export const VALID_TRANSITIONS = Object.freeze({
  idle: ["initiating"],
  initiating: ["ringing", "connecting", "cancelled", "failed", "missed"],
  ringing: ["connecting", "declined", "missed", "cancelled", "failed"],
  connecting: ["connected", "reconnecting", "cancelled", "ended", "failed"],
  connected: ["reconnecting", "ended", "cancelled", "failed"],
  reconnecting: ["connected", "ended", "cancelled", "failed"],
  declined: [],
  missed: [],
  cancelled: [],
  ended: [],
  failed: [],
});

export function canTransition(from, to) {
  if (from === to) return true;
  const list = VALID_TRANSITIONS[from];
  return Array.isArray(list) && list.includes(to);
}

export function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    const err = new Error(`Invalid internet call transition: ${from} -> ${to}`);
    err.code = "invalid_transition";
    throw err;
  }
}

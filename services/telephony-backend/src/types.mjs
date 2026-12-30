/**
 * ASTRA Phase 4 — Canonical 12-state call lifecycle & validation.
 */

export const CALL_STATES = Object.freeze([
  "CREATED",
  "SCHEDULED",
  "AUTHORIZED",
  "INITIATING",
  "RINGING",
  "CONNECTED",
  "AI_ACTIVE",
  "INTERRUPTED",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
]);

export const TERMINAL_STATES = new Set([
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
]);

export const ACTIVE_STATES = new Set([
  "INITIATING",
  "RINGING",
  "CONNECTED",
  "AI_ACTIVE",
  "INTERRUPTED",
]);

export const VALID_TRANSITIONS = Object.freeze({
  CREATED: ["SCHEDULED", "AUTHORIZED", "CANCELLED", "EXPIRED", "FAILED"],
  SCHEDULED: ["AUTHORIZED", "CANCELLED", "EXPIRED", "FAILED"],
  AUTHORIZED: ["INITIATING", "CANCELLED", "EXPIRED", "FAILED"],
  INITIATING: ["RINGING", "CONNECTED", "FAILED", "CANCELLED"],
  RINGING: ["CONNECTED", "FAILED", "CANCELLED"],
  CONNECTED: ["AI_ACTIVE", "INTERRUPTED", "COMPLETED", "FAILED", "CANCELLED"],
  AI_ACTIVE: ["INTERRUPTED", "COMPLETED", "FAILED", "CANCELLED"],
  INTERRUPTED: ["AI_ACTIVE", "COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
  EXPIRED: [],
});

export function canTransition(fromState, toState) {
  if (fromState === toState) return true;
  const allowed = VALID_TRANSITIONS[fromState];
  return Array.isArray(allowed) && allowed.includes(toState);
}

export function assertTransition(fromState, toState) {
  if (!canTransition(fromState, toState)) {
    const err = new Error(`Invalid call state transition: ${fromState} -> ${toState}`);
    err.code = "invalid_transition";
    throw err;
  }
}

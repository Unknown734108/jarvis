/**
 * ASTRA Direct Connect — TypeScript facade & capability helpers.
 *
 * Bridges to `DirectConnectManager.kt` through the single native bridge
 * (`plugin:phone|call_action`). Strictly same-device cellular call awareness
 * and user-confirmed answer/reject — never promises private call audio.
 */

import type { ToolResult } from "./types";

export type CallState = "idle" | "ringing" | "offhook" | "unknown";

export interface DirectConnectCapabilities {
  canDetectState: boolean;
  canReadCallerNumber: boolean;
  canResolveContacts: boolean;
  canAnswerOrReject: boolean;
  canPlaceDirectCall: boolean;
  isDefaultDialer: boolean;
  supportsCallAudioRecording: false;
}

export interface DirectConnectEvent {
  seq: number;
  state: CallState;
  numberMasked: string;
  displayName: string;
  timestampMs: number;
}

export interface DirectConnectSnapshot {
  ok: boolean;
  summary: string;
  seq: number;
  state: CallState;
  displayName: string;
  numberMasked: string;
  startedAtMs: number;
  updatedAtMs: number;
  listening: boolean;
  capabilities: DirectConnectCapabilities;
  history: DirectConnectEvent[];
}

export type DirectConnectAction = "status" | "answer" | "reject" | "request_permissions";

export function formatCallSummary(raw: Partial<DirectConnectSnapshot> | null | undefined): string {
  if (!raw || !raw.ok) {
    return raw?.summary || "Call status is unavailable on this device.";
  }
  const caller = raw.displayName?.trim() || raw.numberMasked?.trim() || "";
  switch (raw.state) {
    case "ringing":
      return caller ? `Incoming call from ${caller}.` : "Incoming call.";
    case "offhook":
      return caller ? `Active call with ${caller}.` : "A call is currently active.";
    case "idle":
      return "No active call.";
    default:
      return raw.summary || "Call state unavailable.";
  }
}

export function missingDirectConnectPermissions(
  caps: Partial<DirectConnectCapabilities> | undefined,
): string[] {
  if (!caps) return ["READ_PHONE_STATE", "ANSWER_PHONE_CALLS", "READ_CONTACTS"];
  const missing: string[] = [];
  if (!caps.canDetectState) missing.push("READ_PHONE_STATE");
  if (!caps.canAnswerOrReject) missing.push("ANSWER_PHONE_CALLS");
  if (!caps.canResolveContacts) missing.push("READ_CONTACTS");
  return missing;
}

export function toCallToolResult(
  raw: (Partial<DirectConnectSnapshot> & { code?: string }) | null | undefined,
): ToolResult {
  if (!raw) {
    return {
      ok: false,
      summary: "Direct Connect did not respond.",
      error: "native_no_response",
    };
  }
  return {
    ok: Boolean(raw.ok),
    summary: raw.summary || formatCallSummary(raw),
    data: raw,
    ...(raw.ok ? {} : { error: raw.code || "call_action_failed" }),
  };
}

/**
 * ASTRA Phase 4 — Direct Connect AI Telephony Types.
 *
 * Security invariant:
 *   The Android client NEVER stores telephony provider (Exotel/Plivo/Twilio) keys.
 *   It communicates exclusively with ASTRA's own authenticated backend URL.
 */

export type TelephonyCallState =
  | "CREATED"
  | "SCHEDULED"
  | "AUTHORIZED"
  | "INITIATING"
  | "RINGING"
  | "CONNECTED"
  | "AI_ACTIVE"
  | "INTERRUPTED"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED";

export type CallSeverity = "LOW" | "NORMAL" | "HIGH" | "CRITICAL";

export interface TelephonyPreferences {
  backendUrl: string;
  registeredNumberMasked: string;
  outboundEnabled: boolean;
  autonomousOptIn: boolean;
  scheduledBriefingEnabled: boolean;
  briefingTimeHhMm: string; // e.g. "08:30"
  quietStartHhMm: string; // e.g. "22:00"
  quietEndHhMm: string; // e.g. "07:30"
  minAutonomousSeverity: Exclude<CallSeverity, "LOW" | "NORMAL">;
  maxCallsPerHour: number;
  maxCallsPerDay: number;
  maxRetries: number;
  cooldownMs: number;
  recordingConsent: boolean;
  language: "en" | "hi" | "hinglish";
}

export const DEFAULT_TELEPHONY_PREFS: TelephonyPreferences = {
  backendUrl: "",
  registeredNumberMasked: "",
  outboundEnabled: false,
  autonomousOptIn: false,
  scheduledBriefingEnabled: false,
  briefingTimeHhMm: "08:30",
  quietStartHhMm: "22:00",
  quietEndHhMm: "07:30",
  minAutonomousSeverity: "CRITICAL",
  maxCallsPerHour: 1,
  maxCallsPerDay: 3,
  maxRetries: 2,
  cooldownMs: 30 * 60_000,
  recordingConsent: false,
  language: "en",
};

export interface TelephonyCallRecord {
  id: string;
  toNumberMasked: string;
  triggerSource: string;
  autonomous: boolean;
  importance: CallSeverity;
  purpose: string;
  state: TelephonyCallState;
  provider: string;
  providerCallSid?: string;
  retryCount: number;
  maxRetries: number;
  failureReason?: string;
  createdAt: number;
  scheduledFor?: number | null;
  expiresAt?: number | null;
  initiatedAt?: number | null;
  connectedAt?: number | null;
  endedAt?: number | null;
  durationSec: number;
  eventLogId?: string;
}

export interface BackendHealthStatus {
  reachable: boolean;
  provider: string;
  providerConfigured: boolean;
  missingConfig: string[];
  registeredNumberConfigured: boolean;
  emergencyHalted: boolean;
  error?: string;
}

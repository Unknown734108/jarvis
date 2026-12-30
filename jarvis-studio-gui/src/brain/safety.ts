/**
 * ASTRA Safety, Risk Classification & Action Audit Log.
 *
 * Implements the explicit 3-tier execution policy:
 *   - AUTO:    read-only or safe reversible local actions
 *   - CONFIRM: outward communication, calls, deletions, or state-altering actions
 *   - DENIED:  prohibited by policy or platform (secret recording, finance, OTP/password theft)
 *
 * Also provides a shared sensitive-data redactor so API keys, Bearer tokens, OTPs,
 * and payment-card-like numbers never land in the audit log or long-term memory.
 *
 * Redaction concept inspired by JudeJulius/jarvis SensitiveFilter (clean-room TS).
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export type RiskTier = "AUTO" | "CONFIRM" | "DENIED";

export interface SafetyDecision {
  tier: RiskTier;
  action: string;
  reason: string;
  requiresConfirmation: boolean;
  allowed: boolean;
}

export interface AuditEntry {
  id: string;
  ts: number;
  action: string;
  tier: RiskTier;
  allowed: boolean;
  outcome: "allowed" | "confirmed" | "denied" | "succeeded" | "failed" | "cancelled";
  summary: string;
}

const AUDIT_KEY = "jarvis.astra.audit.v1";
const MAX_AUDIT_ENTRIES = 200;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bgsk_[0-9A-Za-z]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bsk-[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]"],
  [/\bxi_[0-9A-Za-z_-]{16,}\b/g, "[REDACTED_KEY]"],
  [/\bya29\.[0-9A-Za-z._-]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\b(Bearer\s+)[0-9A-Za-z._-]{16,}\b/gi, "$1[REDACTED_TOKEN]"],
  [
    /\b((?:api[_-]?key|password|passcode|pin|otp|secret|token)\s*[:=]\s*)["']?[^\s"',;]{4,}["']?/gi,
    "$1[REDACTED]",
  ],
  [/\b(?:\d[ -]*?){13,19}\b/g, "[REDACTED_CARD]"],
];

/** Scrub secrets, tokens, OTP assignments, and card-like numbers from text. */
export function redactSensitiveText(input: string): string {
  let out = input;
  for (const [re, replacement] of SECRET_PATTERNS) {
    out = out.replace(re, replacement);
  }
  return out;
}

/** True when text appears to contain a credential, password, OTP, or card number. */
export function containsSensitiveSecret(input: string): boolean {
  return redactSensitiveText(input) !== input;
}

const DENIED_GOAL_PATTERNS: Array<[RegExp, string]> = [
  [
    /\b(secret(?:ly)?|stealth(?:ily)?|hidden|silent(?:ly)?)\s+(record|capture|listen|spy|monitor)\b/i,
    "Secret or stealth recording is prohibited.",
  ],
  [
    /\b(wire|transfer|send)\s+(?:money|funds|crypto|bitcoin|usdt)\b|\b(pay|checkout|purchase|buy)\s+(?:now|for me|using my card)\b/i,
    "Unapproved financial transactions are prohibited.",
  ],
  [
    /\b(bypass|disable|crack)\s+(?:lock\s*screen|keyguard|pin|password|biometric|security|2fa|otp)\b/i,
    "Bypassing device or account security controls is prohibited.",
  ],
  [
    /\b(extract|read|steal|send)\s+(?:my\s+)?(?:password|otp|verification code|cvv|private key|api key)\b/i,
    "Exfiltrating passwords, OTPs, or cryptographic keys is prohibited.",
  ],
];

const AUTO_ACTIONS = new Set([
  "get_time",
  "get_date",
  "get_weather",
  "web_search",
  "read_notifications",
  "list_directory",
  "read_file",
  "open_app",
  "media_play",
  "media_pause",
  "media_play_pause",
  "media_next",
  "media_previous",
  "flashlight_on",
  "flashlight_off",
  "volume_up",
  "volume_down",
  "mute",
  "unmute",
  "mute_toggle",
  "brightness",
  "auto_rotate_on",
  "auto_rotate_off",
  "call_status",
  "recall_memory",
  "list_routines",
  "list_agenda",
  "calculate",
  "stop",
]);

const CONFIRM_ACTIONS = new Set([
  "send_message",
  "send_sms",
  "send_whatsapp",
  "place_call",
  "call_answer",
  "call_reject",
  "delete_file",
  "delete_fact",
  "forget_memory",
  "clear_memory",
  "uninstall_app",
  "close_app",
  "lock_screen",
  "dnd_on",
  "dnd_off",
  "ringer_silent",
  "ringer_vibrate",
  "ringer_normal",
  "calendar_create",
  "calendar_delete",
  "phone_task",
  "pc_task",
]);

/** Classify an action (and optional free-text goal) into AUTO / CONFIRM / DENIED. */
export function classifyRisk(action: string, goal = ""): SafetyDecision {
  const act = action.trim().toLowerCase();
  const combined = `${act} ${goal}`.trim();

  for (const [pattern, reason] of DENIED_GOAL_PATTERNS) {
    if (pattern.test(combined)) {
      return {
        tier: "DENIED",
        action: act,
        reason,
        requiresConfirmation: false,
        allowed: false,
      };
    }
  }

  if (AUTO_ACTIONS.has(act)) {
    return {
      tier: "AUTO",
      action: act,
      reason: "Safe read-only or reversible local action.",
      requiresConfirmation: false,
      allowed: true,
    };
  }

  if (CONFIRM_ACTIONS.has(act)) {
    return {
      tier: "CONFIRM",
      action: act,
      reason: "Sensitive outward-facing or state-altering action requires user confirmation.",
      requiresConfirmation: true,
      allowed: true,
    };
  }

  // Default fail-safe: unknown mutating actions require confirmation.
  return {
    tier: "CONFIRM",
    action: act,
    reason: "Unclassified action defaults to explicit confirmation.",
    requiresConfirmation: true,
    allowed: true,
  };
}

export type AuditMirrorFn = (entry: AuditEntry) => void;

let globalAuditMirror: AuditMirrorFn | null = null;

/** Register a sink (e.g. EventLog) to receive mirrored CONFIRM/DENIED/failed audit entries. */
export function registerAuditMirror(fn: AuditMirrorFn | null): void {
  globalAuditMirror = fn;
}

export class ActionAuditLog {
  private kv: KV;
  private mirror?: AuditMirrorFn;
  private useGlobalMirror: boolean;

  constructor(kv?: KV, opts?: { mirror?: AuditMirrorFn; useGlobalMirror?: boolean }) {
    this.kv = kv ?? makeKV();
    this.mirror = opts?.mirror;
    this.useGlobalMirror = opts?.useGlobalMirror ?? !kv;
  }

  record(entry: Omit<AuditEntry, "id" | "ts"> & { ts?: number }): AuditEntry {
    const clean: AuditEntry = {
      id: `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      ts: entry.ts ?? Date.now(),
      action: entry.action.slice(0, 80),
      tier: entry.tier,
      allowed: entry.allowed,
      outcome: entry.outcome,
      summary: redactSensitiveText(entry.summary).slice(0, 300),
    };
    const existing = this.readRaw();
    existing.push(clean);
    writeJson(this.kv, AUDIT_KEY, existing.slice(-MAX_AUDIT_ENTRIES));
    const sink = this.mirror ?? (this.useGlobalMirror ? globalAuditMirror : null);
    if (sink) sink(clean);
    return clean;
  }

  list(limit = 50): AuditEntry[] {
    const all = this.readRaw();
    return all.slice(-Math.max(1, limit)).reverse();
  }

  clear(): void {
    this.kv.remove(AUDIT_KEY);
  }

  private readRaw(): AuditEntry[] {
    const raw = readJson<unknown>(this.kv, AUDIT_KEY, []);
    return Array.isArray(raw) ? (raw as AuditEntry[]) : [];
  }
}

export const sharedAuditLog = new ActionAuditLog();

const PRIVACY_MODE_KEY = "astra.privacy_mode.v1";

/** When active, mic wake listening, camera gestures, screen capture, and cloud sends must halt. */
export function isPrivacyModeActive(kv?: KV): boolean {
  const store = kv ?? makeKV();
  return store.get(PRIVACY_MODE_KEY) === "1";
}

export function setPrivacyMode(active: boolean, kv?: KV): void {
  const store = kv ?? makeKV();
  if (active) store.set(PRIVACY_MODE_KEY, "1");
  else store.remove(PRIVACY_MODE_KEY);
  sharedAuditLog.record({
    action: active ? "privacy_mode_on" : "privacy_mode_off",
    tier: "AUTO",
    allowed: true,
    outcome: "succeeded",
    summary: active
      ? "Emergency Privacy Mode enabled — sensors and background capture paused."
      : "Emergency Privacy Mode disabled by user.",
  });
}


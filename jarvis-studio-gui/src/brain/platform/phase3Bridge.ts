/**
 * TypeScript IPC bridge for ASTRA Phase 3 native Android capabilities.
 * Maps cleanly onto `tauri-plugin-phone` commands implemented in `Phase3Bridge.kt`.
 * Returns honest `not_on_device` results on desktop/web — never fakes native success.
 */

import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "../tools/httpClient";

export interface NativeBridgeReply {
  ok: boolean;
  summary: string;
  code?: string;
  [key: string]: unknown;
}

export interface NativeVoiceAuthStatus extends NativeBridgeReply {
  modelBundled?: boolean;
  modelLoaded?: boolean;
  modelId?: string;
  keystoreReady?: boolean;
  enrolledCount?: number;
  profiles?: Array<{ id: string; role: string; label: string; dim: number }>;
  rateLimitAllowed?: boolean;
  rateLimitWaitMs?: number;
}

export interface NativeMoodReply extends NativeBridgeReply {
  mood?: string;
  blipState?: string;
  reason?: string;
}

export interface NativeSafeTextReply extends NativeBridgeReply {
  covered?: boolean;
  lines?: string[];
  text?: string;
}

export interface NativeOcrReply extends NativeBridgeReply {
  engine?: string;
  text?: string;
}

async function callNative<T extends NativeBridgeReply>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (!inTauri()) {
    return {
      ok: false,
      code: "not_on_device",
      summary: `Native command "${cmd}" is only available inside the Android app.`,
    } as T;
  }
  try {
    const res = await invoke<T>(`plugin:phone|${cmd}`, args);
    return res ?? ({ ok: false, code: "empty_response", summary: "No response from native plugin." } as T);
  } catch (err) {
    return {
      ok: false,
      code: "invoke_error",
      summary: err instanceof Error ? err.message : String(err),
    } as T;
  }
}

export const screenCaptureBridge = {
  status: () => callNative<NativeBridgeReply & { status?: string; hasCapture?: boolean; deviceLocked?: boolean; sensitivePackage?: boolean }>("screen_capture_status"),
  requestConsent: () => callNative<NativeBridgeReply & { status?: string }>("screen_capture_request"),
  consume: (clearOnly = false) =>
    callNative<NativeBridgeReply & { mime?: string; base64?: string; cleared?: boolean }>(
      "screen_capture_consume",
      { clearOnly },
    ),
};

export const voiceAuthBridge = {
  status: () => callNative<NativeVoiceAuthStatus>("voice_auth_action", { action: "status", profileId: "" }),
  deleteProfile: (profileId: string) =>
    callNative<NativeVoiceAuthStatus>("voice_auth_action", { action: "delete", profileId }),
  resetProfiles: () =>
    callNative<NativeVoiceAuthStatus>("voice_auth_action", { action: "reset", profileId: "" }),
  attemptEnroll: () =>
    callNative<NativeVoiceAuthStatus>("voice_auth_action", { action: "enroll", profileId: "" }),
  attemptVerify: () =>
    callNative<NativeVoiceAuthStatus>("voice_auth_action", { action: "verify", profileId: "" }),
};

export const eventLogBridge = {
  record: (entry: {
    id?: string;
    category: string;
    title: string;
    detail: string;
    outcome?: string;
  }) =>
    callNative<NativeBridgeReply & { id?: string }>("event_log_action", {
      action: "record",
      id: entry.id ?? "",
      category: entry.category,
      title: entry.title,
      detail: entry.detail,
      outcome: entry.outcome ?? "info",
      sinceMs: 0,
      limit: 50,
    }),
  list: (sinceMs = 0, limit = 50) =>
    callNative<NativeBridgeReply & { items?: Array<{ id: string; ts: number; category: string; title: string; detail: string; outcome: string }> }>(
      "event_log_action",
      { action: "list", id: "", category: "", title: "", detail: "", outcome: "", sinceMs, limit },
    ),
  summary: (sinceMs = 0) =>
    callNative<NativeBridgeReply & { count?: number }>("event_log_action", {
      action: "summary",
      id: "",
      category: "",
      title: "",
      detail: "",
      outcome: "",
      sinceMs,
      limit: 200,
    }),
  delete: (id: string) =>
    callNative<NativeBridgeReply>("event_log_action", {
      action: "delete",
      id,
      category: "",
      title: "",
      detail: "",
      outcome: "",
      sinceMs: 0,
      limit: 1,
    }),
  clear: () =>
    callNative<NativeBridgeReply>("event_log_action", {
      action: "clear",
      id: "",
      category: "",
      title: "",
      detail: "",
      outcome: "",
      sinceMs: 0,
      limit: 1,
    }),
};

export const reminderAlarmsBridge = {
  upsert: (entry: { id: string; label: string; triggerAtMs: number; recurringDaily?: boolean }) =>
    callNative<
      NativeBridgeReply & {
        count?: number;
        scheduled?: boolean;
        exact?: boolean;
        notifications?: boolean;
        nextAtMs?: number;
        error?: string;
      }
    >("reminder_alarms_sync", {
      action: "upsert",
      id: entry.id,
      label: entry.label,
      triggerAtMs: entry.triggerAtMs,
      recurringDaily: Boolean(entry.recurringDaily),
    }),
  remove: (id: string) =>
    callNative<NativeBridgeReply & { count?: number }>("reminder_alarms_sync", {
      action: "remove",
      id,
      label: "",
      triggerAtMs: 0,
      recurringDaily: false,
    }),
  list: () =>
    callNative<NativeBridgeReply & { items?: Array<{ id: string; label: string; triggerAtMs: number; recurringDaily: boolean }> }>(
      "reminder_alarms_sync",
      { action: "list", id: "", label: "", triggerAtMs: 0, recurringDaily: false },
    ),
  evaluate: () =>
    callNative<NativeBridgeReply & { fireNow?: unknown[]; droppedLate?: unknown[]; future?: unknown[] }>(
      "reminder_alarms_sync",
      { action: "evaluate", id: "", label: "", triggerAtMs: 0, recurringDaily: false },
    ),
};

export const companionMoodBridge = {
  get: () => callNative<NativeMoodReply>("companion_mood"),
};

export const screenPrivacyBridge = {
  safeText: () => callNative<NativeSafeTextReply>("screen_safe_text"),
};

export const offlineOcrBridge = {
  recognize: (opts: { base64?: string; useLastCapture?: boolean; script?: "latin" | "devanagari" }) =>
    callNative<NativeOcrReply>("recognize_text_offline", {
      base64: opts.base64 ?? "",
      useLastCapture: Boolean(opts.useLastCapture),
      script: opts.script ?? "latin",
    }),
};

export const proactiveBgBridge = {
  status: () =>
    callNative<
      NativeBridgeReply & {
        lastRunMs?: number;
        pendingTriggers?: number;
        pendingCallIntents?: number;
        schedulerType?: string;
        exactTimingGuaranteed?: boolean;
        audit?: Array<{ ts: number; triggerId: string; disposition: string; reason: string; title: string }>;
      }
    >("proactive_bg_action", { action: "status", payloadJson: "" }),
  schedule: () => callNative<NativeBridgeReply>("proactive_bg_action", { action: "schedule", payloadJson: "" }),
  runNow: () => callNative<NativeBridgeReply>("proactive_bg_action", { action: "run_now", payloadJson: "" }),
  syncConfig: (cfg: Record<string, unknown>) =>
    callNative<NativeBridgeReply>("proactive_bg_action", {
      action: "sync_config",
      payloadJson: JSON.stringify(cfg),
    }),
  enqueueTrigger: (trigger: {
    id: string;
    dedupeKey: string;
    topic: string;
    title: string;
    severity: "LOW" | "NORMAL" | "HIGH" | "CRITICAL";
    createdAtMs: number;
    dueAtMs: number;
    expiresAtMs?: number;
  }) =>
    callNative<NativeBridgeReply>("proactive_bg_action", {
      action: "enqueue_trigger",
      payloadJson: JSON.stringify(trigger),
    }),
  drainCalls: () =>
    callNative<
      NativeBridgeReply & {
        intents?: Array<{
          id: string;
          dedupeKey: string;
          topic: string;
          title: string;
          severity: string;
          reason: string;
          createdAtMs: number;
        }>;
      }
    >("proactive_bg_action", { action: "drain_calls", payloadJson: "" }),
};

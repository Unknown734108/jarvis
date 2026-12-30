/**
 * ASTRA Phase 5 — Internet-Only AI Calling Client (LiveKit + FCM).
 *
 * Primary calling path: Wi-Fi / mobile data only — NO SIM, NO Exotel required.
 * Never fakes ringing or CONNECTED states without real backend + media proof.
 * Records genuine call lifecycle events into Phase 3 EventLogStore.
 */

import { sharedEventLog, type EventLogStore } from "./eventLog";
import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export type InternetCallState =
  | "idle"
  | "initiating"
  | "ringing"
  | "connecting"
  | "connected"
  | "declined"
  | "missed"
  | "cancelled"
  | "reconnecting"
  | "ended"
  | "failed";

export type VoicePhase = "idle" | "listening" | "thinking" | "speaking" | "reconnecting";

export interface InternetCallConfig {
  backendUrl: string;
  deviceId: string;
  deviceLabel: string;
  deviceToken: string;
  deviceTokenExpiresAt: number;
  allowInternetCalls: boolean;
}

export interface ActiveInternetCall {
  id: string;
  roomName: string;
  reason: string;
  severity: "NORMAL" | "HIGH" | "CRITICAL";
  state: InternetCallState;
  voicePhase: VoicePhase;
  muted: boolean;
  speakerOn: boolean;
  connectedAt: number | null;
  expiresAt: number;
  endReason?: string;
}

export interface InternetBackendHealth {
  reachable: boolean;
  mode: string;
  requiresSim: boolean;
  livekitConfigured: boolean;
  livekitMissing: string[];
  fcmConfigured: boolean;
  fcmMissing: string[];
  emergencyHalted: boolean;
  error?: string;
}

const CFG_KEY = "jarvis.astra.icall.config.v1";

export const DEFAULT_ICALL_CONFIG: InternetCallConfig = {
  backendUrl: "",
  deviceId: "",
  deviceLabel: "Samsung Galaxy A33",
  deviceToken: "",
  deviceTokenExpiresAt: 0,
  allowInternetCalls: false,
};

export class InternetCallingClient {
  private kv: KV;
  private eventLog: EventLogStore;
  private fetchImpl: typeof fetch;
  private current: ActiveInternetCall | null = null;
  private onEmergencyStopHooks: Array<() => void> = [];

  constructor(opts?: { kv?: KV; eventLog?: EventLogStore; fetchImpl?: typeof fetch }) {
    this.kv = opts?.kv ?? makeKV();
    this.eventLog = opts?.eventLog ?? sharedEventLog;
    this.fetchImpl = opts?.fetchImpl ?? fetch;
  }

  onEmergencyStop(fn: () => void): void {
    this.onEmergencyStopHooks.push(fn);
  }

  getConfig(): InternetCallConfig {
    const saved = readJson<Partial<InternetCallConfig>>(this.kv, CFG_KEY, {});
    return { ...DEFAULT_ICALL_CONFIG, ...saved };
  }

  saveConfig(patch: Partial<InternetCallConfig>): InternetCallConfig {
    const next = { ...this.getConfig(), ...patch };
    writeJson(this.kv, CFG_KEY, next);
    return next;
  }

  getActiveCall(): ActiveInternetCall | null {
    return this.current;
  }

  async checkHealth(): Promise<InternetBackendHealth> {
    const base = this.getConfig().backendUrl.trim().replace(/\/+$/, "");
    if (!base) {
      return {
        reachable: false,
        mode: "internet-only",
        requiresSim: false,
        livekitConfigured: false,
        livekitMissing: ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"],
        fcmConfigured: false,
        fcmMissing: ["FCM_PROJECT_ID", "FCM_ACCESS_TOKEN"],
        emergencyHalted: false,
        error: "Internet calling backend URL not configured.",
      };
    }
    try {
      const resp = await this.fetchImpl(`${base}/health`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const j = (await resp.json()) as Record<string, unknown>;
      return {
        reachable: true,
        mode: String(j.mode ?? "internet-only"),
        requiresSim: Boolean(j.requiresSim),
        livekitConfigured: Boolean(j.livekitConfigured),
        livekitMissing: Array.isArray(j.livekitMissing) ? (j.livekitMissing as string[]) : [],
        fcmConfigured: Boolean(j.fcmConfigured),
        fcmMissing: Array.isArray(j.fcmMissing) ? (j.fcmMissing as string[]) : [],
        emergencyHalted: Boolean(j.emergencyHalted),
      };
    } catch (err) {
      return {
        reachable: false,
        mode: "internet-only",
        requiresSim: false,
        livekitConfigured: false,
        livekitMissing: [],
        fcmConfigured: false,
        fcmMissing: [],
        emergencyHalted: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  receiveIncomingPush(payload: {
    callId: string;
    roomName: string;
    reason?: string;
    severity?: "NORMAL" | "HIGH" | "CRITICAL";
    expiresAt: number;
    nowMs?: number;
  }): { accepted: boolean; reason: string; call: ActiveInternetCall | null } {
    const now = payload.nowMs ?? Date.now();
    if (!this.getConfig().allowInternetCalls) {
      return { accepted: false, reason: "internet_calls_disabled", call: this.current };
    }
    if (now >= payload.expiresAt) {
      this.eventLog.record({
        category: "task",
        title: "Missed internet call (expired push)",
        detail: payload.reason || payload.callId,
        outcome: "cancelled",
      });
      return { accepted: false, reason: "expired_push", call: this.current };
    }
    if (this.current && this.current.id === payload.callId) {
      return { accepted: false, reason: "duplicate_call", call: this.current };
    }
    this.current = {
      id: payload.callId,
      roomName: payload.roomName,
      reason: payload.reason || "ASTRA wants to speak with you.",
      severity: payload.severity || "HIGH",
      state: "ringing",
      voicePhase: "idle",
      muted: false,
      speakerOn: false,
      connectedAt: null,
      expiresAt: payload.expiresAt,
    };
    this.eventLog.record({
      category: "task",
      title: "Incoming ASTRA internet call",
      detail: this.current.reason,
      outcome: "pending",
    });
    return { accepted: true, reason: "ringing", call: this.current };
  }

  async answer(): Promise<{ ok: boolean; error?: string; livekitUrl?: string; calleeToken?: string }> {
    if (!this.current || this.current.state !== "ringing") {
      return { ok: false, error: "no_ringing_call" };
    }
    const cfg = this.getConfig();
    const base = cfg.backendUrl.trim().replace(/\/+$/, "");
    if (!base || !cfg.deviceToken) {
      return { ok: false, error: "backend_or_token_missing" };
    }
    try {
      const resp = await this.fetchImpl(`${base}/v1/calls/${this.current.id}/answer`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.deviceToken}` },
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        livekitUrl?: string;
        calleeToken?: string;
      };
      if (!resp.ok || !json.ok || !json.calleeToken) {
        return { ok: false, error: json.error || `HTTP ${resp.status}` };
      }
      // Strictly enters `connecting` — NEVER `connected` until real ICE/media proof!
      this.current = { ...this.current, state: "connecting" };
      return { ok: true, livekitUrl: json.livekitUrl, calleeToken: json.calleeToken };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  confirmMediaConnected(nowMs = Date.now()): void {
    if (!this.current || (this.current.state !== "connecting" && this.current.state !== "reconnecting")) return;
    this.current = {
      ...this.current,
      state: "connected",
      voicePhase: "listening",
      connectedAt: this.current.connectedAt ?? nowMs,
    };
    this.eventLog.record({
      category: "task",
      title: "ASTRA internet call connected",
      detail: `Room ${this.current.roomName} media track established.`,
      outcome: "succeeded",
    });
  }

  toggleMute(): boolean {
    if (!this.current) return false;
    this.current = { ...this.current, muted: !this.current.muted };
    return this.current.muted;
  }

  toggleSpeaker(): boolean {
    if (!this.current) return false;
    this.current = { ...this.current, speakerOn: !this.current.speakerOn };
    return this.current.speakerOn;
  }

  decline(reason = "user_declined"): void {
    if (!this.current) return;
    this.eventLog.record({
      category: "task",
      title: "ASTRA internet call declined",
      detail: this.current.reason,
      outcome: "cancelled",
    });
    this.current = { ...this.current, state: "declined", endReason: reason, voicePhase: "idle" };
  }

  end(reason = "user_ended"): void {
    if (!this.current) return;
    this.eventLog.record({
      category: "task",
      title: "ASTRA internet call ended",
      detail: `${reason} — ${this.current.reason}`,
      outcome: "info",
    });
    this.current = { ...this.current, state: "ended", endReason: reason, voicePhase: "idle" };
  }

  emergencyStop(): void {
    for (const hook of this.onEmergencyStopHooks) {
      try {
        hook();
      } catch {
        /* ignore hook errors so STOP always finishes */
      }
    }
    this.saveConfig({ allowInternetCalls: false });
    if (this.current && !["declined", "missed", "cancelled", "ended", "failed"].includes(this.current.state)) {
      this.current = { ...this.current, state: "cancelled", endReason: "emergency_stop", voicePhase: "idle" };
    }
    this.eventLog.record({
      category: "system",
      title: "Emergency STOP: internet calling halted",
      detail: "Mic, TTS, active call, and incoming internet calls halted.",
      outcome: "cancelled",
    });
  }

  clearFinishedCall(): void {
    if (this.current && ["declined", "missed", "cancelled", "ended", "failed"].includes(this.current.state)) {
      this.current = null;
    }
  }
}

export const sharedInternetCallingClient = new InternetCallingClient();

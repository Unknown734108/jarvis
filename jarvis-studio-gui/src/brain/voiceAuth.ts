/**
 * ASTRA Voice Identity & Owner Authentication (Track 3 — Frontend Policy Layer).
 *
 * IMPORTANT:
 *   The candidate speaker-verification checkpoint
 *   `3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx` (28.23 MiB, Alibaba DAMO /
 *   sherpa-onnx, Apache-2.0 code trained on VoxCeleb CC BY-SA 4.0) is NOT bundled
 *   in the APK pending dataset redistribution license approval.
 *
 *   This module provides the verified policy, role model, greetings, challenge-
 *   response helper, rate limiting, FAR/FRR evaluation math, and fallback rules.
 *   It never stores raw audio or biometric embeddings in WebView storage — real
 *   embeddings belong strictly in Android Keystore AES-GCM (`SpeakerProfileStore.kt`).
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export type SpeakerRole = "owner" | "guest" | "unknown";

export const OWNER_GREETING = "Welcome back, boss. What are we doing today?";
export const UNKNOWN_GREETING = "Sorry. You're not my boss. Access denied.";

export const VOICE_AUTH_MODEL_INFO = {
  id: "3dspeaker_speech_campplus_sv_en_voxceleb_16k",
  filename: "3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx",
  sizeBytes: 29_596_978,
  embeddingDim: 512,
  sampleRateHz: 16_000,
  fbankBins: 80,
  codeLicense: "Apache-2.0 (modelscope/3D-Speaker, k2-fsa/sherpa-onnx)",
  datasetLicense: "CC BY-SA 4.0 (VoxCeleb)",
  bundled: false,
  reasonNotBundled:
    "Not bundled pending commercial/redistribution license review of VoxCeleb (CC BY-SA 4.0) training data and on-device Galaxy A33 5G benchmarking.",
} as const;

export interface VoiceAuthSettings {
  enabled: boolean;
  ownerThreshold: number;
  guestThreshold: number;
  requireDeviceAuthForHighRisk: boolean;
  fallbackEnabled: boolean;
  challengeResponseEnabled: boolean;
  guests: Array<{ id: string; label: string; allowedScopes: string[] }>;
}

export const DEFAULT_VOICE_AUTH_SETTINGS: VoiceAuthSettings = {
  enabled: false,
  ownerThreshold: 0.72,
  guestThreshold: 0.65,
  requireDeviceAuthForHighRisk: true,
  fallbackEnabled: true,
  challengeResponseEnabled: true,
  guests: [],
};

const SETTINGS_KEY = "astra.voice_auth.settings.v1";

/** High-risk actions that voice biometrics ALONE must NEVER authorize. */
const HIGH_RISK_ACTIONS = new Set([
  "payment",
  "transfer_money",
  "change_password",
  "delete_account",
  "export_secrets",
  "reset_voice_profile",
  "disable_security",
  "uninstall_app",
  "clear_all_memory",
  "send_money",
  "place_international_call",
]);

export function requiresDeviceAuth(action: string): boolean {
  return HIGH_RISK_ACTIONS.has((action ?? "").trim().toLowerCase());
}

export function loadVoiceAuthSettings(kv?: KV): VoiceAuthSettings {
  const saved = readJson<Partial<VoiceAuthSettings>>(kv ?? makeKV(), SETTINGS_KEY, {});
  return {
    ...DEFAULT_VOICE_AUTH_SETTINGS,
    ...saved,
    ownerThreshold: clampThreshold(saved.ownerThreshold, DEFAULT_VOICE_AUTH_SETTINGS.ownerThreshold),
    guestThreshold: clampThreshold(saved.guestThreshold, DEFAULT_VOICE_AUTH_SETTINGS.guestThreshold),
    guests: Array.isArray(saved.guests) ? saved.guests.slice(0, 10) : [],
    requireDeviceAuthForHighRisk: true, // invariant — cannot be disabled
  };
}

export function saveVoiceAuthSettings(next: VoiceAuthSettings, kv?: KV): void {
  writeJson(kv ?? makeKV(), SETTINGS_KEY, {
    ...next,
    ownerThreshold: clampThreshold(next.ownerThreshold, DEFAULT_VOICE_AUTH_SETTINGS.ownerThreshold),
    guestThreshold: clampThreshold(next.guestThreshold, DEFAULT_VOICE_AUTH_SETTINGS.guestThreshold),
    requireDeviceAuthForHighRisk: true,
    guests: (next.guests ?? []).slice(0, 10),
  });
}

function clampThreshold(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0.45, Math.min(0.95, Number(value.toFixed(2))));
}

/** Greeting based on verified speaker role (never leaks private data to unknown callers). */
export function greetingForRole(role: SpeakerRole, guestLabel?: string): string {
  if (role === "owner") return OWNER_GREETING;
  if (role === "guest") return `Hello${guestLabel ? ` ${guestLabel}` : ""}. Guest access is active.`;
  return UNKNOWN_GREETING;
}

/** Cosine similarity between two equal-length embeddings. Returns 0 on invalid input. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

/** Anti-replay challenge phrases rotated randomly. */
const CHALLENGE_WORDS = [
  "amber",
  "cobalt",
  "horizon",
  "lotus",
  "meridian",
  "orchid",
  "pulsar",
  "quartz",
  "saffron",
  "zenith",
];

export function createVoiceChallenge(): { nonce: string; phrase: string; expiresAt: number } {
  const pick = (offset: number) =>
    CHALLENGE_WORDS[Math.floor((Math.random() * 1000 + offset) % CHALLENGE_WORDS.length)];
  const digit = Math.floor(10 + Math.random() * 90);
  const nonce = `vc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    nonce,
    phrase: `Say: "${pick(0)} ${pick(3)} ${digit}"`,
    expiresAt: Date.now() + 20_000,
  };
}

/** Rate limiter with exponential lockout after repeated failed speaker checks. */
export class VoiceAuthRateLimiter {
  private failures = 0;
  private lockedUntil = 0;

  check(now = Date.now()): { allowed: boolean; waitMs: number; failures: number } {
    if (now < this.lockedUntil) {
      return { allowed: false, waitMs: this.lockedUntil - now, failures: this.failures };
    }
    return { allowed: true, waitMs: 0, failures: this.failures };
  }

  recordFailure(now = Date.now()): { lockedUntil: number; waitMs: number; failures: number } {
    this.failures += 1;
    let waitMs = 0;
    if (this.failures >= 3) {
      const power = Math.min(this.failures - 3, 5);
      waitMs = Math.min(15_000 * 2 ** power, 5 * 60_000);
      this.lockedUntil = now + waitMs;
    }
    return { lockedUntil: this.lockedUntil, waitMs, failures: this.failures };
  }

  recordSuccess(): void {
    this.failures = 0;
    this.lockedUntil = 0;
  }
}

/** Compute False Acceptance Rate (FAR) & False Rejection Rate (FRR) at a given threshold. */
export function evaluateFarFrr(
  ownerScores: number[],
  impostorScores: number[],
  threshold: number,
): { far: number; frr: number; ownerCount: number; impostorCount: number } {
  const frr = ownerScores.length
    ? ownerScores.filter((s) => s < threshold).length / ownerScores.length
    : 0;
  const far = impostorScores.length
    ? impostorScores.filter((s) => s >= threshold).length / impostorScores.length
    : 0;
  return {
    far: Number(far.toFixed(4)),
    frr: Number(frr.toFixed(4)),
    ownerCount: ownerScores.length,
    impostorCount: impostorScores.length,
  };
}

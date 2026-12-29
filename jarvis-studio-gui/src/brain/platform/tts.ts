/**
 * Unified ASTRA TTS adapter: ElevenLabs (`eleven_flash_v2_5`) primary when an
 * API key is configured, with automatic fallback to on-device WebView TTS on
 * missing key, budget cap, timeout, network error, or playback failure.
 */

import { synthesizeWithElevenLabs } from "../providers/elevenlabs";
import type { UsageLimits } from "../usageTracker";

export interface SpeakWithFallbackOpts {
  text: string;
  elevenlabsKey?: string;
  voiceId?: string;
  limits?: UsageLimits;
  signal?: AbortSignal;
  playBlob?: (blob: Blob, signal?: AbortSignal) => Promise<void>;
  fallbackSpeak: (text: string) => Promise<void>;
}

export interface SpeakOutcome {
  provider: "elevenlabs" | "device";
  fellBack: boolean;
  reason?: string;
}

async function defaultPlayBlob(blob: Blob, signal?: AbortSignal): Promise<void> {
  if (typeof URL === "undefined" || typeof Audio === "undefined") {
    throw new Error("Audio playback unavailable in this environment.");
  }
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        audio.onended = null;
        audio.onerror = null;
      };
      const onAbort = () => {
        audio.pause();
        cleanup();
        resolve();
      };
      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error("Audio element failed to play ElevenLabs output."));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      audio.play().catch((err) => {
        cleanup();
        reject(err);
      });
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function speakWithFallback(opts: SpeakWithFallbackOpts): Promise<SpeakOutcome> {
  const clean = (opts.text ?? "").trim();
  if (!clean) return { provider: "device", fellBack: false };
  if (!opts.elevenlabsKey?.trim()) {
    await opts.fallbackSpeak(clean);
    return { provider: "device", fellBack: false };
  }

  const synth = await synthesizeWithElevenLabs({
    apiKey: opts.elevenlabsKey,
    text: clean,
    voiceId: opts.voiceId,
    limits: opts.limits,
    signal: opts.signal,
  });

  if (!synth.ok || !synth.audio) {
    await opts.fallbackSpeak(clean);
    return {
      provider: "device",
      fellBack: true,
      reason: synth.error || "ElevenLabs unavailable",
    };
  }

  try {
    await (opts.playBlob ?? defaultPlayBlob)(synth.audio, opts.signal);
    return { provider: "elevenlabs", fellBack: false };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    await opts.fallbackSpeak(clean);
    return { provider: "device", fellBack: true, reason };
  }
}

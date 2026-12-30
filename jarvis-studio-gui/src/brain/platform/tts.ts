/**
 * Unified ASTRA TTS adapter: ElevenLabs (`eleven_flash_v2_5`) primary when
 * selected and configured, with automatic fallback to on-device WebView TTS on
 * missing key, budget cap, timeout, network error, or playback failure.
 *
 * Interruption / STOP invariant:
 *   If `signal` is aborted before or during synthesis or playback, the adapter
 *   stops immediately and NEVER triggers `fallbackSpeak` after cancellation.
 */

import { synthesizeWithElevenLabs } from "../providers/elevenlabs";
import type { UsageLimits } from "../usageTracker";

export interface SpeakWithFallbackOpts {
  text: string;
  elevenlabsKey?: string;
  /** True when user explicitly selected ElevenLabs (default: true if key provided). */
  useElevenLabs?: boolean;
  voiceId?: string;
  limits?: UsageLimits;
  signal?: AbortSignal;
  playBlob?: (blob: Blob, signal?: AbortSignal) => Promise<void>;
  fallbackSpeak: (text: string) => Promise<void>;
}

export interface SpeakOutcome {
  provider: "elevenlabs" | "device" | "aborted";
  fellBack: boolean;
  reason?: string;
}

/** True when ElevenLabs TTS should be used for speech output. */
export function shouldUseElevenLabs(ttsMode?: string, elevenlabsKey?: string): boolean {
  return ttsMode === "elevenlabs" && Boolean(elevenlabsKey?.trim());
}

async function defaultPlayBlob(blob: Blob, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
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
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch {
          /* ignore */
        }
        cleanup();
        resolve();
      };
      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        if (signal?.aborted) resolve();
        else reject(new Error("Audio element failed to play ElevenLabs output."));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      audio.play().catch((err) => {
        cleanup();
        if (signal?.aborted) resolve();
        else reject(err);
      });
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function speakWithFallback(opts: SpeakWithFallbackOpts): Promise<SpeakOutcome> {
  const clean = (opts.text ?? "").trim();
  if (!clean) return { provider: "device", fellBack: false };
  if (opts.signal?.aborted) return { provider: "aborted", fellBack: false, reason: "aborted" };

  const wantEleven =
    opts.useElevenLabs !== undefined
      ? opts.useElevenLabs && Boolean(opts.elevenlabsKey?.trim())
      : Boolean(opts.elevenlabsKey?.trim());

  if (!wantEleven) {
    await opts.fallbackSpeak(clean);
    return { provider: "device", fellBack: false };
  }

  const synth = await synthesizeWithElevenLabs({
    apiKey: opts.elevenlabsKey!,
    text: clean,
    voiceId: opts.voiceId,
    limits: opts.limits,
    signal: opts.signal,
  });

  // Never start device TTS right after the user hit STOP / mute / push-to-talk.
  if (opts.signal?.aborted) {
    return { provider: "aborted", fellBack: false, reason: "aborted" };
  }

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
    if (opts.signal?.aborted) {
      return { provider: "aborted", fellBack: false, reason: "aborted" };
    }
    return { provider: "elevenlabs", fellBack: false };
  } catch (err) {
    if (opts.signal?.aborted) {
      return { provider: "aborted", fellBack: false, reason: "aborted" };
    }
    const reason = err instanceof Error ? err.message : String(err);
    await opts.fallbackSpeak(clean);
    return { provider: "device", fellBack: true, reason };
  }
}

export { ChunkedTtsQueue, splitSpeechChunks } from "./ttsQueue";

/**
 * ElevenLabs TTS Provider Client (ASTRA Voice Engine).
 *
 * Security invariants:
 *   - API key is passed exclusively in the `xi-api-key` header (never query params or logs).
 *   - Stored only in Android Keystore via `configSecrets.ts` ("elevenlabsKey").
 *   - Respects daily character/request limits via `UsageTracker`.
 *   - Fails cleanly on timeout/error so callers can fall back immediately to on-device TTS.
 */

import { platformFetch } from "../tools/httpClient";
import { splitKeys } from "../resolveConfig";
import { sharedUsageTracker, type UsageLimits, type UsageTracker } from "../usageTracker";

export const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io/v1";
export const DEFAULT_ELEVENLABS_MODEL = "eleven_flash_v2_5";
export const DEFAULT_ELEVENLABS_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"; // George (clear, calm)

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category?: string;
}

export interface ElevenLabsSynthesizeOpts {
  apiKey: string;
  text: string;
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  speed?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  usageTracker?: UsageTracker;
  limits?: UsageLimits;
}

export interface ElevenLabsAudioResult {
  ok: boolean;
  audio?: Blob;
  characters: number;
  provider: "elevenlabs";
  error?: string;
}

/** List voices reachable by the user's ElevenLabs key. */
export async function listElevenLabsVoices(
  rawKey: string,
  timeoutMs = 8000,
): Promise<ElevenLabsVoice[]> {
  const [apiKey] = splitKeys(rawKey);
  if (!apiKey) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await platformFetch()(`${ELEVENLABS_BASE_URL}/voices`, {
      method: "GET",
      headers: { "xi-api-key": apiKey },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      throw new Error(`ElevenLabs voices ${res.status}`);
    }
    const json = (await res.json()) as {
      voices?: Array<{ voice_id?: string; name?: string; category?: string }>;
    };
    return (json.voices ?? [])
      .filter((v) => v.voice_id && v.name)
      .map((v) => ({
        voiceId: String(v.voice_id),
        name: String(v.name),
        category: v.category,
      }));
  } finally {
    clearTimeout(timer);
  }
}

/** Synthesize speech audio via ElevenLabs REST API with low-latency Flash v2.5. */
export async function synthesizeWithElevenLabs(
  opts: ElevenLabsSynthesizeOpts,
): Promise<ElevenLabsAudioResult> {
  const [apiKey] = splitKeys(opts.apiKey);
  const text = (opts.text ?? "").trim();
  if (!apiKey) {
    return { ok: false, characters: 0, provider: "elevenlabs", error: "No ElevenLabs API key configured." };
  }
  if (!text) {
    return { ok: false, characters: 0, provider: "elevenlabs", error: "Empty text." };
  }

  const tracker = opts.usageTracker ?? sharedUsageTracker;
  const budget = tracker.canCall("elevenlabs", opts.limits, text.length);
  if (!budget.ok) {
    return { ok: false, characters: 0, provider: "elevenlabs", error: budget.reason };
  }

  const voiceId = encodeURIComponent(opts.voiceId?.trim() || DEFAULT_ELEVENLABS_VOICE_ID);
  const url = `${ELEVENLABS_BASE_URL}/text-to-speech/${voiceId}?output_format=mp3_44100_128`;
  const ctrl = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 8000;
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onExternalAbort = () => ctrl.abort();
  opts.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const res = await platformFetch()(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
        "xi-api-key": apiKey,
      },
      body: JSON.stringify({
        text,
        model_id: opts.modelId || DEFAULT_ELEVENLABS_MODEL,
        voice_settings: {
          stability: opts.stability ?? 0.45,
          similarity_boost: opts.similarityBoost ?? 0.78,
          ...(typeof opts.speed === "number" ? { speed: Math.max(0.7, Math.min(1.2, opts.speed)) } : {}),
        },
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return {
        ok: false,
        characters: 0,
        provider: "elevenlabs",
        error: `ElevenLabs TTS HTTP ${res.status}`,
      };
    }
    const audio = await res.blob();
    tracker.recordTts("elevenlabs", text.length);
    return { ok: true, audio, characters: text.length, provider: "elevenlabs" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      characters: 0,
      provider: "elevenlabs",
      error: msg.slice(0, 160),
    };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onExternalAbort);
  }
}

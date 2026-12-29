/**
 * Unified, secret-safe health checks for ASTRA's three core cloud services:
 * Google Gemini, Groq, and ElevenLabs.
 *
 * Security invariants:
 *   - Credentials travel exclusively in HTTP headers (`x-goog-api-key`,
 *     `Authorization: Bearer`, `xi-api-key`) — never in URL query params.
 *   - Returned health reports contain status, latency, and safe error summaries;
 *     they NEVER echo raw API keys or provider secrets.
 */

import { platformFetch } from "../tools/httpClient";
import { splitKeys } from "../resolveConfig";
import { ELEVENLABS_BASE_URL } from "./elevenlabs";

export type CoreApiProvider = "gemini" | "groq" | "elevenlabs";

export interface ProviderHealthResult {
  provider: CoreApiProvider;
  configured: boolean;
  ok: boolean;
  status?: number;
  latencyMs: number;
  summary: string;
}

async function probe(
  provider: CoreApiProvider,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<ProviderHealthResult> {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await platformFetch()(url, {
      method: "GET",
      headers,
      signal: ctrl.signal,
    });
    const latencyMs = Date.now() - started;
    if (res.ok) {
      return {
        provider,
        configured: true,
        ok: true,
        status: res.status,
        latencyMs,
        summary: `${provider} reachable (${res.status}) in ${latencyMs}ms.`,
      };
    }
    return {
      provider,
      configured: true,
      ok: false,
      status: res.status,
      latencyMs,
      summary:
        res.status === 401 || res.status === 403
          ? `${provider} rejected the API key (HTTP ${res.status}).`
          : `${provider} returned HTTP ${res.status}.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      provider,
      configured: true,
      ok: false,
      latencyMs,
      summary: `${provider} check failed: ${msg.slice(0, 120)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkGeminiHealth(
  rawKey: string | undefined,
  timeoutMs = 8000,
): Promise<ProviderHealthResult> {
  const [key] = splitKeys(rawKey);
  if (!key) {
    return {
      provider: "gemini",
      configured: false,
      ok: false,
      latencyMs: 0,
      summary: "Gemini API key is not configured.",
    };
  }
  return probe(
    "gemini",
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
    { "x-goog-api-key": key },
    timeoutMs,
  );
}

export async function checkGroqHealth(
  rawKey: string | undefined,
  timeoutMs = 8000,
): Promise<ProviderHealthResult> {
  const [key] = splitKeys(rawKey);
  if (!key) {
    return {
      provider: "groq",
      configured: false,
      ok: false,
      latencyMs: 0,
      summary: "Groq API key is not configured.",
    };
  }
  return probe(
    "groq",
    "https://api.groq.com/openai/v1/models",
    { Authorization: `Bearer ${key}` },
    timeoutMs,
  );
}

export async function checkElevenLabsHealth(
  rawKey: string | undefined,
  timeoutMs = 8000,
): Promise<ProviderHealthResult> {
  const [key] = splitKeys(rawKey);
  if (!key) {
    return {
      provider: "elevenlabs",
      configured: false,
      ok: false,
      latencyMs: 0,
      summary: "ElevenLabs API key is not configured.",
    };
  }
  return probe("elevenlabs", `${ELEVENLABS_BASE_URL}/voices`, { "xi-api-key": key }, timeoutMs);
}

export async function checkAllCoreApis(keys: {
  geminiKey?: string;
  groqKey?: string;
  elevenlabsKey?: string;
}): Promise<ProviderHealthResult[]> {
  return Promise.all([
    checkGeminiHealth(keys.geminiKey),
    checkGroqHealth(keys.groqKey),
    checkElevenLabsHealth(keys.elevenlabsKey),
  ]);
}

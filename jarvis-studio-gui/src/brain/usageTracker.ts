/**
 * ASTRA Per-Provider Usage & Spending Guardrails.
 *
 * Tracks daily request counts, estimated tokens (Gemini/Groq), and synthesized
 * characters (ElevenLabs) so paid APIs never silently burn unbounded quota.
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export interface ProviderDailyUsage {
  date: string;
  requests: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  ttsCharacters: number;
}

export interface UsageLimits {
  /** Max daily requests per provider (0 = unlimited). */
  dailyRequests?: number;
  /** Max daily ElevenLabs characters (0 = unlimited). */
  dailyTtsCharacters?: number;
}

const STORAGE_KEY = "jarvis.astra.usage.v1";

function todayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Rough heuristic (~4 chars/token) when a provider does not report token usage. */
export function estimateTokens(text: string): number {
  return Math.max(0, Math.ceil((text || "").length / 4));
}

export class UsageTracker {
  private kv: KV;

  constructor(kv?: KV) {
    this.kv = kv ?? makeKV();
  }

  private loadAll(): Record<string, ProviderDailyUsage> {
    const raw = readJson<unknown>(this.kv, STORAGE_KEY, {});
    return raw && typeof raw === "object" ? (raw as Record<string, ProviderDailyUsage>) : {};
  }

  private ensure(
    all: Record<string, ProviderDailyUsage>,
    provider: string,
    date: string,
  ): ProviderDailyUsage {
    const existing = all[provider];
    if (!existing || existing.date !== date) {
      all[provider] = {
        date,
        requests: 0,
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        ttsCharacters: 0,
      };
    }
    return all[provider];
  }

  recordLlm(provider: string, inputCharsOrText: string, outputCharsOrText: string): void {
    const all = this.loadAll();
    const row = this.ensure(all, provider.toLowerCase(), todayKey());
    row.requests += 1;
    row.estimatedInputTokens += estimateTokens(inputCharsOrText);
    row.estimatedOutputTokens += estimateTokens(outputCharsOrText);
    writeJson(this.kv, STORAGE_KEY, all);
  }

  recordTts(provider: string, characters: number): void {
    const all = this.loadAll();
    const row = this.ensure(all, provider.toLowerCase(), todayKey());
    row.requests += 1;
    row.ttsCharacters += Math.max(0, Math.round(characters));
    writeJson(this.kv, STORAGE_KEY, all);
  }

  get(provider: string): ProviderDailyUsage {
    const all = this.loadAll();
    const date = todayKey();
    const row = all[provider.toLowerCase()];
    if (!row || row.date !== date) {
      return {
        date,
        requests: 0,
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        ttsCharacters: 0,
      };
    }
    return { ...row };
  }

  canCall(
    provider: string,
    limits: UsageLimits = {},
    plannedTtsChars = 0,
  ): { ok: boolean; reason?: string } {
    const row = this.get(provider);
    if (limits.dailyRequests && limits.dailyRequests > 0 && row.requests >= limits.dailyRequests) {
      return {
        ok: false,
        reason: `Daily request limit (${limits.dailyRequests}) reached for ${provider}.`,
      };
    }
    if (
      limits.dailyTtsCharacters &&
      limits.dailyTtsCharacters > 0 &&
      row.ttsCharacters + plannedTtsChars > limits.dailyTtsCharacters
    ) {
      return {
        ok: false,
        reason: `Daily TTS character limit (${limits.dailyTtsCharacters}) would be exceeded for ${provider}.`,
      };
    }
    return { ok: true };
  }

  snapshot(): Record<string, ProviderDailyUsage> {
    return this.loadAll();
  }

  reset(): void {
    this.kv.remove(STORAGE_KEY);
  }
}

export const sharedUsageTracker = new UsageTracker();

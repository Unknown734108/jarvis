/**
 * ASTRA Track 8 — Proactive Intelligence Policy.
 * Quiet hours (including midnight wrap), rate limiting / cooldown, deduplication,
 * relevance threshold, user suppression feedback, and explainable rationale.
 */

import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export interface ProactiveConfig {
  enabled: boolean;
  quietStart: string; // "HH:MM", e.g. "22:00"
  quietEnd: string; // "HH:MM", e.g. "07:30"
  cooldownMs: number;
  minRelevance: number; // 0..1
  mutedTopics: string[];
}

export interface ProactiveCandidate {
  key: string;
  topic: string;
  title: string;
  relevance: number;
  urgent?: boolean;
  rationale: string;
}

export interface ProactiveDecision {
  surface: boolean;
  why: string;
}

const CFG_KEY = "jarvis.astra.proactive.v1";

export const DEFAULT_PROACTIVE_CONFIG: ProactiveConfig = {
  enabled: true,
  quietStart: "22:00",
  quietEnd: "07:30",
  cooldownMs: 30 * 60_000,
  minRelevance: 0.6,
  mutedTopics: [],
};

function hhmmToMins(s: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec((s ?? "").trim());
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** True when `now` falls inside quiet hours (supports midnight wrap, e.g. 22:00 → 07:30). */
export function isInQuietHours(cfg: ProactiveConfig, now: Date = new Date()): boolean {
  const start = hhmmToMins(cfg.quietStart);
  const end = hhmmToMins(cfg.quietEnd);
  if (start < 0 || end < 0 || start === end) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  if (start < end) return mins >= start && mins < end;
  return mins >= start || mins < end;
}

export function loadProactiveConfig(kv?: KV): ProactiveConfig {
  const saved = readJson<Partial<ProactiveConfig>>(kv ?? makeKV(), CFG_KEY, {});
  return {
    ...DEFAULT_PROACTIVE_CONFIG,
    ...saved,
    mutedTopics: Array.isArray(saved.mutedTopics) ? saved.mutedTopics.slice(0, 40) : [],
  };
}

export function saveProactiveConfig(cfg: ProactiveConfig, kv?: KV): void {
  writeJson(kv ?? makeKV(), CFG_KEY, cfg);
}

export class ProactiveGate {
  private lastShown = new Map<string, number>();
  private lastGlobal = 0;

  evaluate(
    candidate: ProactiveCandidate,
    cfg: ProactiveConfig = DEFAULT_PROACTIVE_CONFIG,
    now: Date = new Date(),
  ): ProactiveDecision {
    if (!cfg.enabled) return { surface: false, why: "Proactive suggestions are turned off." };
    const topic = candidate.topic.trim().toLowerCase();
    if (cfg.mutedTopics.map((t) => t.toLowerCase()).includes(topic)) {
      return { surface: false, why: `Topic "${candidate.topic}" is muted by user feedback.` };
    }
    if (!candidate.urgent && isInQuietHours(cfg, now)) {
      return { surface: false, why: `Held during quiet hours (${cfg.quietStart}–${cfg.quietEnd}).` };
    }
    if (!candidate.urgent && candidate.relevance < cfg.minRelevance) {
      return {
        surface: false,
        why: `Relevance ${candidate.relevance.toFixed(2)} is below threshold ${cfg.minRelevance.toFixed(2)}.`,
      };
    }
    const ms = now.getTime();
    const prevKey = this.lastShown.get(candidate.key);
    if (prevKey !== undefined && ms - prevKey < cfg.cooldownMs) {
      return { surface: false, why: "Deduplicated — recently surfaced." };
    }
    if (!candidate.urgent && this.lastGlobal > 0 && ms - this.lastGlobal < cfg.cooldownMs) {
      return { surface: false, why: "Rate-limited by proactive cooldown." };
    }
    this.lastShown.set(candidate.key, ms);
    this.lastGlobal = ms;
    return { surface: true, why: candidate.rationale };
  }

  muteTopic(topic: string, cfg: ProactiveConfig, kv?: KV): ProactiveConfig {
    const clean = topic.trim().toLowerCase();
    if (!clean || cfg.mutedTopics.includes(clean)) return cfg;
    const next = { ...cfg, mutedTopics: [...cfg.mutedTopics, clean].slice(0, 40) };
    saveProactiveConfig(next, kv);
    return next;
  }
}

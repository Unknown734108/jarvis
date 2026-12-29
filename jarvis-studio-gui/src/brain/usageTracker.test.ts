import { describe, it, expect } from "vitest";
import { UsageTracker, estimateTokens } from "./usageTracker";
import type { KV } from "./memory/store";

function memKv(): KV {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

describe("UsageTracker", () => {
  it("tracks LLM requests and estimated tokens per provider", () => {
    const tracker = new UsageTracker(memKv());
    tracker.recordLlm("groq", "hello world", "hi there, sir!");
    const g = tracker.get("groq");
    expect(g.requests).toBe(1);
    expect(g.estimatedInputTokens).toBe(estimateTokens("hello world"));
    expect(g.estimatedOutputTokens).toBe(estimateTokens("hi there, sir!"));
  });

  it("enforces daily request and TTS character limits", () => {
    const tracker = new UsageTracker(memKv());
    tracker.recordTts("elevenlabs", 950);
    expect(tracker.canCall("elevenlabs", { dailyTtsCharacters: 1000 }, 40).ok).toBe(true);
    expect(tracker.canCall("elevenlabs", { dailyTtsCharacters: 1000 }, 100).ok).toBe(false);
    expect(tracker.canCall("elevenlabs", { dailyRequests: 1 }).ok).toBe(false);
  });
});

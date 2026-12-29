import { describe, it, expect, vi, afterEach } from "vitest";
import { synthesizeWithElevenLabs } from "./elevenlabs";
import { UsageTracker } from "../usageTracker";
import type { KV } from "../memory/store";

function memKv(): KV {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

describe("synthesizeWithElevenLabs", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends key via xi-api-key header and records TTS character usage", async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => fakeBlob,
    });
    vi.stubGlobal("fetch", fetchMock);

    const tracker = new UsageTracker(memKv());
    const result = await synthesizeWithElevenLabs({
      apiKey: "xi_test_key_123\nsecond_key",
      text: "Hello from ASTRA",
      usageTracker: tracker,
    });

    expect(result.ok).toBe(true);
    expect(result.characters).toBe(16);
    expect(tracker.get("elevenlabs").ttsCharacters).toBe(16);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).not.toContain("xi_test_key_123");
    expect(init.headers["xi-api-key"]).toBe("xi_test_key_123");
  });

  it("blocks synthesis when daily TTS character budget would be exceeded", async () => {
    const tracker = new UsageTracker(memKv());
    tracker.recordTts("elevenlabs", 95);
    const res = await synthesizeWithElevenLabs({
      apiKey: "xi_test_key_123",
      text: "Ten chars!",
      usageTracker: tracker,
      limits: { dailyTtsCharacters: 100 },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("limit");
  });

  it("fails cleanly without key", async () => {
    const res = await synthesizeWithElevenLabs({ apiKey: "", text: "Hi" });
    expect(res.ok).toBe(false);
  });
});

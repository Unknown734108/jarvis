import { afterEach, describe, expect, it, vi } from "vitest";
import { speakWithFallback } from "./tts";

describe("speakWithFallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses device TTS directly when no ElevenLabs key is configured", async () => {
    const fallback = vi.fn(async () => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await speakWithFallback({ text: "Hello", fallbackSpeak: fallback });
    expect(out).toEqual({ provider: "device", fellBack: false });
    expect(fallback).toHaveBeenCalledWith("Hello");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("plays ElevenLabs audio when synthesis succeeds", async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => fakeBlob }));
    const playBlob = vi.fn(async () => {});
    const fallback = vi.fn(async () => {});
    const out = await speakWithFallback({
      text: "Hello from ASTRA",
      elevenlabsKey: "xi_test_123",
      playBlob,
      fallbackSpeak: fallback,
    });
    expect(out).toEqual({ provider: "elevenlabs", fellBack: false });
    expect(playBlob).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("falls back cleanly to device TTS when ElevenLabs returns an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    const fallback = vi.fn(async () => {});
    const out = await speakWithFallback({
      text: "Hello",
      elevenlabsKey: "xi_test_123",
      fallbackSpeak: fallback,
    });
    expect(out.provider).toBe("device");
    expect(out.fellBack).toBe(true);
    expect(fallback).toHaveBeenCalledWith("Hello");
  });
});

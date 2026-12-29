import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldUseElevenLabs, speakWithFallback } from "./tts";

describe("speakWithFallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("checks shouldUseElevenLabs strictly on mode + non-empty key", () => {
    expect(shouldUseElevenLabs("elevenlabs", "xi_key")).toBe(true);
    expect(shouldUseElevenLabs("elevenlabs", "")).toBe(false);
    expect(shouldUseElevenLabs("android", "xi_key")).toBe(false);
  });

  it("uses device TTS directly when no ElevenLabs key is configured or mode is device", async () => {
    const fallback = vi.fn(async () => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await speakWithFallback({ text: "Hello", fallbackSpeak: fallback })).toEqual({
      provider: "device",
      fellBack: false,
    });
    expect(
      await speakWithFallback({
        text: "Hello",
        elevenlabsKey: "xi_key",
        useElevenLabs: false,
        fallbackSpeak: fallback,
      }),
    ).toEqual({ provider: "device", fellBack: false });
    expect(fallback).toHaveBeenCalledTimes(2);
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
      useElevenLabs: true,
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
      useElevenLabs: true,
      fallbackSpeak: fallback,
    });
    expect(out.provider).toBe("device");
    expect(out.fellBack).toBe(true);
    expect(fallback).toHaveBeenCalledWith("Hello");
  });

  it("never falls back to device TTS when aborted before or during synthesis (STOP)", async () => {
    const ctl1 = new AbortController();
    ctl1.abort();
    const fallback = vi.fn(async () => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const preAborted = await speakWithFallback({
      text: "Hello",
      elevenlabsKey: "xi_test_123",
      useElevenLabs: true,
      signal: ctl1.signal,
      fallbackSpeak: fallback,
    });
    expect(preAborted.provider).toBe("aborted");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();

    const ctl2 = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        ctl2.abort();
        throw new DOMException("Aborted", "AbortError");
      }),
    );
    const midAborted = await speakWithFallback({
      text: "Hello",
      elevenlabsKey: "xi_test_123",
      useElevenLabs: true,
      signal: ctl2.signal,
      fallbackSpeak: fallback,
    });
    expect(midAborted.provider).toBe("aborted");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("stops playback cleanly without fallback when aborted mid-audio", async () => {
    const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => fakeBlob }));
    const ctl = new AbortController();
    const fallback = vi.fn(async () => {});
    const playBlob = vi.fn(async () => {
      ctl.abort();
      throw new Error("interrupted");
    });
    const out = await speakWithFallback({
      text: "Hello",
      elevenlabsKey: "xi_test_123",
      useElevenLabs: true,
      signal: ctl.signal,
      playBlob,
      fallbackSpeak: fallback,
    });
    expect(out.provider).toBe("aborted");
    expect(fallback).not.toHaveBeenCalled();
  });
});

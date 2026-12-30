import { describe, expect, it, vi } from "vitest";
import { ChunkedTtsQueue, speakWithFallback, splitSpeechChunks } from "./tts";

describe("Objective 1 — Live ChunkedTtsQueue + speakWithFallback pipeline", () => {
  it("splits English and Hindi/Devanagari replies into sequential chunks with zero overlap", async () => {
    const text = "Hello boss. Your agenda is clear। आज कोई मीटिंग नहीं है। Ready whenever you are!";
    const chunks = splitSpeechChunks(text, 35);
    expect(chunks.length).toBeGreaterThanOrEqual(3);

    const queue = new ChunkedTtsQueue();
    let inFlight = 0;
    let maxInFlight = 0;
    const played: string[] = [];

    const results = await queue.speak(
      text,
      {
        speakChunk: async (chunk, signal) =>
          speakWithFallback({
            text: chunk,
            useElevenLabs: false,
            signal,
            fallbackSpeak: async (s) => {
              inFlight += 1;
              maxInFlight = Math.max(maxInFlight, inFlight);
              played.push(s);
              await new Promise((r) => setTimeout(r, 8));
              inFlight -= 1;
            },
          }),
      },
      35,
    );

    expect(maxInFlight).toBe(1);
    expect(played).toEqual(chunks);
    expect(results.every((r) => r.provider === "device")).toBe(true);
  });

  it("cancels queued and in-flight audio on STOP without falling back to device TTS", async () => {
    const queue = new ChunkedTtsQueue();
    const played: string[] = [];
    const onStop = vi.fn();

    const p = queue.speak(
      "First sentence will be interrupted. Second sentence must never play. Third sentence must never play.",
      {
        onStop,
        speakChunk: async (chunk, signal) => {
          played.push(chunk);
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 120);
            signal.addEventListener("abort", () => {
              clearTimeout(t);
              resolve();
            }, { once: true });
          });
          if (signal.aborted) return { provider: "aborted", fellBack: false };
          return { provider: "elevenlabs", fellBack: false };
        },
      },
      40,
    );

    await new Promise((r) => setTimeout(r, 15));
    queue.stop(onStop);
    const results = await p;

    expect(onStop).toHaveBeenCalled();
    expect(played.length).toBe(1);
    expect(results.some((r) => r.chunk.includes("Second"))).toBe(false);
    expect(queue.speaking).toBe(false);
  });

  it("prevents stale audio resumption when a new utterance barges in", async () => {
    const queue = new ChunkedTtsQueue();
    const events: string[] = [];

    const first = queue.speak(
      "Old sentence one. Old sentence two.",
      {
        speakChunk: async (chunk, signal) => {
          events.push(`start:${chunk}`);
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 50);
            signal.addEventListener("abort", () => {
              clearTimeout(t);
              resolve();
            }, { once: true });
          });
          if (signal.aborted) {
            events.push(`aborted:${chunk}`);
            return { provider: "aborted", fellBack: false };
          }
          events.push(`done:${chunk}`);
          return { provider: "device", fellBack: false };
        },
      },
      20,
    );

    await new Promise((r) => setTimeout(r, 10));
    const second = queue.speak(
      "New reply.",
      {
        speakChunk: async (chunk) => {
          events.push(`new:${chunk}`);
          return { provider: "device", fellBack: false };
        },
      },
      20,
    );

    await Promise.all([first, second]);
    expect(events.some((e) => e.includes("Old sentence two"))).toBe(false);
    expect(events.some((e) => e === "new:New reply.")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { formatNotifications } from "./platform/index";
import { ChunkedTtsQueue, splitSpeechChunks } from "./platform/tts";

describe("Batch 4 — notification triage integration & TTS queue re-export", () => {
  const now = 1_700_000_000_000;

  it("tags urgent and low-priority notifications while redacting OTPs", () => {
    const out = formatNotifications(
      [
        { app: "Phone", title: "Missed call", text: "Emergency callback needed", time: now - 60_000 },
        { app: "Shop", title: "Big sale", text: "50% discount offer today", time: now - 120_000 },
        { app: "Bank", title: "Auth", text: "Your OTP is 987654", time: now - 180_000 },
      ],
      now,
    );
    expect(out).toContain("[URGENT] Phone · Missed call");
    expect(out).toContain("[LOW] Shop · Big sale");
    expect(out).not.toContain("987654");
    expect(out).toContain("••••");
  });

  it("suppresses non-urgent notifications during quiet hours and muted packages", () => {
    const out = formatNotifications(
      [
        { app: "SpamApp", title: "Promo", text: "Flash offer", time: now - 60_000 },
        { app: "WhatsApp", title: "Friend", text: "Hey there", time: now - 60_000 },
        { app: "Phone", title: "SOS", text: "Urgent hospital update", time: now - 60_000 },
      ],
      now,
      { inQuietHours: true, mutedPackages: new Set(["SpamApp"]) },
    );
    expect(out).toContain("[URGENT] Phone · SOS");
    expect(out).not.toContain("SpamApp");
    expect(out).not.toContain("Hey there");
    expect(out).toContain("2 additional notification(s) suppressed");
  });

  it("re-exports ChunkedTtsQueue and splitSpeechChunks from tts.ts", async () => {
    const chunks = splitSpeechChunks("Hello boss. ASTRA is ready।", 15);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    const spoken: string[] = [];
    const queue = new ChunkedTtsQueue();
    await queue.speak(
      "First sentence. Second sentence.",
      {
        speakChunk: async (chunk) => {
          spoken.push(chunk);
          return { provider: "device", fellBack: false };
        },
      },
      18,
    );
    expect(spoken).toEqual(["First sentence.", "Second sentence."]);
  });
});

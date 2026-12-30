import { describe, expect, it } from "vitest";
import {
  BLIP_ALL_STATES,
  detectBlipEmotion,
  resolveBlipState,
} from "./blipState";

describe("blipState", () => {
  it("defines all 11 canonical Blip states", () => {
    expect(BLIP_ALL_STATES).toEqual([
      "idle",
      "listening",
      "thinking",
      "processing",
      "speaking",
      "attention",
      "tapped",
      "sleeping",
      "angry",
      "laughing",
      "crying",
    ]);
  });

  it("enforces operational priority over emotional reactions and sleeping", () => {
    expect(resolveBlipState({ status: "listening", emotion: "laughing" })).toBe("listening");
    expect(resolveBlipState({ status: "processing", emotion: "crying" })).toBe("processing");
    expect(resolveBlipState({ status: "working", emotion: "angry" })).toBe("processing");
    expect(resolveBlipState({ status: "speaking", sleeping: true })).toBe("speaking");
    expect(resolveBlipState({ status: "speaking", emotion: "crying" })).toBe("speaking");
    expect(resolveBlipState({ status: "thinking", emotion: "laughing" })).toBe("thinking");
  });

  it("lets attention override ordinary emotional reactions and sleeping", () => {
    expect(resolveBlipState({ status: "idle", attention: true, emotion: "laughing" })).toBe(
      "attention",
    );
    expect(resolveBlipState({ status: "idle", attention: true, sleeping: true })).toBe("attention");
    expect(resolveBlipState({ status: "crying", attention: true })).toBe("attention");
  });

  it("shows tapped over emotion and sleeping, and sleeping only when genuinely idle", () => {
    expect(resolveBlipState({ status: "idle", tapped: true, emotion: "angry" })).toBe("tapped");
    expect(resolveBlipState({ status: "idle", emotion: "laughing", sleeping: true })).toBe(
      "laughing",
    );
    expect(resolveBlipState({ status: "idle", sleeping: true })).toBe("sleeping");
    expect(resolveBlipState({ status: "idle" })).toBe("idle");
  });

  it("detects emotional reactions conservatively and ignores misleading/ordinary text", () => {
    // True positives
    expect(detectBlipEmotion("Haha, that's a classic bug!")).toBe("laughing");
    expect(detectBlipEmotion("That cracked me up!")).toBe("laughing");
    expect(detectBlipEmotion("That's hilarious 😂")).toBe("laughing");
    expect(detectBlipEmotion("I'm so sorry for your loss. My condolences.")).toBe("crying");
    expect(detectBlipEmotion("That is heartbreaking. 💔")).toBe("crying");
    expect(detectBlipEmotion("Blocked for safety: I cannot bypass confirmation.")).toBe("angry");
    expect(detectBlipEmotion("Security alert: unexpected outbound request.")).toBe("angry");

    // Ordinary & misleading text — MUST stay null
    expect(detectBlipEmotion("Your next meeting is at 10:30 AM.")).toBeNull();
    expect(detectBlipEmotion("What does unauthorized mean?")).toBeNull();
    expect(detectBlipEmotion("I checked the security alert log — nothing urgent.")).toBeNull();
    expect(detectBlipEmotion("The HTTP error returned 'unauthorized' (401).")).toBeNull();
    expect(detectBlipEmotion("No security alert found.")).toBeNull();
    expect(detectBlipEmotion("I'm really sorry, I couldn't connect to Wi-Fi right now.")).toBeNull();
    expect(detectBlipEmotion("Don't say \"haha\" in formal emails.")).toBeNull();
    expect(detectBlipEmotion("A 'good joke' is usually short and surprising.")).toBeNull();
    expect(detectBlipEmotion("That's not hilarious at all.")).toBeNull();
    expect(detectBlipEmotion("I'm not crying over spilled milk.")).toBeNull();
    expect(detectBlipEmotion("")).toBeNull();
  });
});

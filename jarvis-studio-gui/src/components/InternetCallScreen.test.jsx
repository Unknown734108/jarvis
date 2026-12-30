import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Phase 5 §8 — InternetCallScreen Blip exclusion contract", () => {
  it("contains zero references to AstraBlip or holographic Blip expressions", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/InternetCallScreen.jsx"),
      "utf8",
    );
    expect(src).not.toMatch(/AstraBlip|blipState|detectBlipEmotion/);
    expect(src).toContain("astra-emblem.webp");
    expect(src).toContain("Incoming voice call");
    expect(src).toContain("Answer call");
    expect(src).toContain("Decline call");
    expect(src).toContain("End call");
  });
});

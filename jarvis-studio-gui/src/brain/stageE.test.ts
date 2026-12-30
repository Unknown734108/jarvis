import { describe, expect, it } from "vitest";
import {
  buildAntiRepetitionNote,
  buildPersonalityPrompt,
  effectiveSarcasmLevel,
} from "./personality";
import { BLIP_ALL_STATES, describeBlipState, resolveBlipState } from "../components/blipState";

describe("Stage E personality, anti-repetition & Blip state explanations", () => {
  it("clamps sarcasm to 0 in professional mode or urgent turns", () => {
    expect(effectiveSarcasmLevel({ mode: "witty", sarcasmLevel: 70 }, false)).toBe(70);
    expect(effectiveSarcasmLevel({ mode: "witty", sarcasmLevel: 70, urgencyAware: true }, true)).toBe(0);
    expect(effectiveSarcasmLevel({ mode: "professional", sarcasmLevel: 80 }, false)).toBe(0);

    const urgentPrompt = buildPersonalityPrompt(
      { mode: "witty", sarcasmLevel: 80, urgencyAware: true, languageMode: "hinglish" },
      { urgent: true, recentOpeners: ["Sure thing, let me check that."] },
    );
    expect(urgentPrompt).toContain("URGENCY OVERRIDE");
    expect(urgentPrompt).toMatch(/Hinglish/i);
    expect(urgentPrompt).toContain("Sure thing, let me");
  });

  it("builds deduplicated anti-repetition notes", () => {
    const note = buildAntiRepetitionNote(["All set, boss!", "All set, boss!", "Got it, opening now."]);
    expect(note).toContain('"All set, boss!"');
    expect(note).toContain('"Got it, opening now."');
    expect(buildAntiRepetitionNote([])).toBe("");
  });

  it("explains all 11 Blip states truthfully and keeps operational priority", () => {
    expect(BLIP_ALL_STATES.length).toBe(11);
    for (const st of BLIP_ALL_STATES) {
      expect(describeBlipState(st).length).toBeGreaterThan(8);
    }
    expect(resolveBlipState({ status: "listening", emotion: "laughing" })).toBe("listening");
    expect(resolveBlipState({ status: "processing", emotion: "crying" })).toBe("processing");
    expect(resolveBlipState({ status: "speaking", sleeping: true })).toBe("speaking");
    expect(resolveBlipState({ attention: true, emotion: "laughing" })).toBe("attention");
    expect(describeBlipState("attention", "Waiting to confirm SMS")).toBe("Waiting to confirm SMS");
  });
});

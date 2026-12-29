import { describe, it, expect } from "vitest";
import { buildPersonalityPrompt } from "./personality";

describe("personality engine", () => {
  it("builds ASTRA witty prompt by default with accuracy guardrail", () => {
    const p = buildPersonalityPrompt();
    expect(p).toContain("ASTRA");
    expect(p).toContain("witty");
    expect(p).toContain("ACCURACY OVER STYLE");
  });

  it("supports JARVIS identity, concise mode, and custom honorific", () => {
    const p = buildPersonalityPrompt({
      identity: "JARVIS",
      mode: "concise",
      honorific: "Boss",
    });
    expect(p).toContain("JARVIS");
    expect(p).toContain("ultra-brief");
    expect(p).toContain('"Boss"');
  });
});

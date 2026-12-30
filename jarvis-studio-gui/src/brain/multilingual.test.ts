import { describe, expect, it } from "vitest";
import {
  detectLanguage,
  languageDirective,
  normalizeLocalMultilingualCommand,
  sttLanguageHint,
  ttsLocaleFor,
} from "./multilingual";
import { routeLocally } from "./localRouter";
import { isNoiseTranscript } from "./platform/stt";

describe("multilingual voice support", () => {
  it("detects English, Hindi (Devanagari), and Hinglish", () => {
    expect(detectLanguage("Open YouTube and set a timer")).toBe("en");
    expect(detectLanguage("आज की तारीख क्या है")).toBe("hi");
    expect(detectLanguage("aaj ka time kya hai")).toBe("hinglish");
    expect(detectLanguage("flashlight on karo")).toBe("hinglish");
  });

  it("selects STT hints and TTS locales honestly", () => {
    expect(sttLanguageHint("auto")).toBeUndefined();
    expect(sttLanguageHint("hinglish")).toBeUndefined();
    expect(sttLanguageHint("en")).toBe("en");
    expect(sttLanguageHint("hi")).toBe("hi");
    expect(ttsLocaleFor("hi")).toBe("hi-IN");
    expect(ttsLocaleFor("auto", "नमस्ते")).toBe("hi-IN");
    expect(ttsLocaleFor("hinglish")).toBe("en-IN");
    expect(languageDirective("hinglish")).toMatch(/Hinglish/i);
  });

  it("normalizes common Hindi/Hinglish local commands into localRouter", () => {
    expect(normalizeLocalMultilingualCommand("ruk jao")).toBe("stop");
    expect(normalizeLocalMultilingualCommand("flashlight on karo")).toBe("turn on flashlight");
    expect(normalizeLocalMultilingualCommand("volume kam karo")).toBe("volume down");
    expect(normalizeLocalMultilingualCommand("Spotify kholo")).toBe("open spotify");

    expect(routeLocally("ruk jao")?.kind).toBe("stop");
    expect(routeLocally("flashlight on karo")).toMatchObject({
      kind: "dispatch",
      action: "flashlight_on",
    });
    expect(routeLocally("Spotify kholo")).toMatchObject({
      kind: "dispatch",
      action: "open_app",
      spec: { type: "open_app", target: "spotify" },
    });
  });

  it("screens both Hey ASTRA and legacy Hey JARVIS Whisper prompt echoes", () => {
    expect(isNoiseTranscript("Hey ASTRA, a voice command for a phone assistant.")).toBe(true);
    expect(isNoiseTranscript("Hey JARVIS, a voice command for a phone assistant.")).toBe(true);
    expect(isNoiseTranscript("a voice command for a phone assistant")).toBe(true);
    expect(isNoiseTranscript("call mom")).toBe(false);
  });
});

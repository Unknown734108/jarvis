import { describe, it, expect } from "vitest";
import { isEmergencyStop, routeLocally } from "./localRouter";

describe("localRouter", () => {
  it("detects emergency STOP phrases including wake prefixes", () => {
    expect(isEmergencyStop("stop")).toBe(true);
    expect(isEmergencyStop("Hey Astra, cancel everything!")).toBe(true);
    expect(isEmergencyStop("stop talking")).toBe(true);
    expect(isEmergencyStop("tell me a story about a stop sign")).toBe(false);
  });

  it("answers time, date, and arithmetic without an LLM", () => {
    const fixed = new Date("2026-12-29T10:15:00");
    const t = routeLocally("what time is it?", fixed);
    expect(t?.kind).toBe("answer");

    const d = routeLocally("what day is today", fixed);
    expect(d?.kind).toBe("answer");
    if (d?.kind === "answer") expect(d.text).toContain("2026");

    const m = routeLocally("what is 12 times 12?");
    expect(m).toEqual({ kind: "answer", action: "calculate", text: "144." });

    const p = routeLocally("what is 15% of 240?");
    expect(p).toEqual({ kind: "answer", action: "calculate", text: "15% of 240 is 36." });

    expect(routeLocally("what is 10 / 0?")).toBeNull();
  });

  it("lowers device and app commands to standard ActionSpecs", () => {
    expect(routeLocally("turn on the flashlight")).toMatchObject({
      kind: "dispatch",
      action: "flashlight_on",
      spec: { type: "device", do: "flashlight_on" },
    });
    expect(routeLocally("pause music")).toMatchObject({
      kind: "dispatch",
      action: "media_pause",
      spec: { type: "device", do: "media_pause" },
    });
    expect(routeLocally("who is calling")).toMatchObject({
      kind: "dispatch",
      action: "call_status",
      spec: { type: "call_action", action: "status" },
    });
    expect(routeLocally("open Spotify")).toMatchObject({
      kind: "dispatch",
      action: "open_app",
      spec: { type: "open_app", target: "Spotify" },
    });
  });

  it("defers compound and natural-language commands to the LLM", () => {
    expect(routeLocally("open Spotify and play lo-fi beats")).toBeNull();
    expect(routeLocally("open my settings and check battery")).toBeNull();
    expect(routeLocally("summarize my meeting notes")).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import { StructuredMemoryStore } from "./structured";
import type { KV } from "./store";

function memKv(): KV {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

describe("StructuredMemoryStore", () => {
  it("upserts, reinforces, corrects, and removes typed memories", () => {
    const store = new StructuredMemoryStore(memKv());
    const a = store.upsert({
      category: "preference",
      contextKey: "coffee_order",
      content: "Prefers black iced coffee with no sugar",
      tags: ["drink", "morning"],
    });
    expect(a).not.toBeNull();
    expect(a!.reinforcementCount).toBe(1);

    const b = store.upsert({
      category: "preference",
      contextKey: "coffee_order",
      content: "Prefers black cold brew with no sugar",
    });
    expect(b!.id).toBe(a!.id);
    expect(b!.reinforcementCount).toBe(2);

    expect(store.correct(a!.id, "Prefers oat milk latte")).toBe(true);
    expect(store.list("preference")[0].content).toBe("Prefers oat milk latte");

    expect(store.remove(a!.id)).toBe(true);
    expect(store.list("preference")).toHaveLength(0);
  });

  it("refuses to store API keys, passwords, or card numbers", () => {
    const store = new StructuredMemoryStore(memKv());
    expect(
      store.upsert({
        category: "fact",
        contextKey: "my_key",
        content: "My Gemini key is AIzaSyDummySecretValue1234567890",
      }),
    ).toBeNull();
    expect(
      store.upsert({
        category: "fact",
        contextKey: "wifi",
        content: "password=SuperSecretWifiPass",
      }),
    ).toBeNull();
    expect(store.list()).toHaveLength(0);
  });

  it("ranks relevant records above unrelated ones and omits expired entries", () => {
    const now = 1_700_000_000_000;
    const store = new StructuredMemoryStore(memKv());
    store.upsert(
      { category: "project", contextKey: "astra", content: "ASTRA targets Galaxy A33 5G Android 16", tags: ["android"] },
      now,
    );
    store.upsert(
      { category: "person", contextKey: "mom", content: "Mom's birthday is in March" },
      now,
    );
    store.upsert(
      { category: "fact", contextKey: "temp", content: "Temporary note", expiresAt: now - 1000 },
      now - 2000,
    );
    const hits = store.search("Galaxy Android project", { now });
    expect(hits[0].record.contextKey).toBe("astra");
    expect(store.list().some((r) => r.contextKey === "temp")).toBe(false);
  });

  it("records and queries Android app quirks per package", () => {
    const store = new StructuredMemoryStore(memKv());
    store.recordAppQuirk(
      "com.spotify.music",
      "MEDIA_PLAY_FROM_SEARCH",
      "Use MediaSession transportControls.playFromSearch instead of intent.",
    );
    store.recordAppQuirk(
      "com.spotify.music",
      "MEDIA_PLAY_FROM_SEARCH",
      "Open Spotify first if MediaSession is null, then playFromSearch.",
    );
    const quirks = store.quirksForPackage("com.spotify.music");
    expect(quirks).toHaveLength(1);
    expect(quirks[0].occurrenceCount).toBe(2);
    expect(quirks[0].workaround).toContain("Open Spotify first");
  });
});

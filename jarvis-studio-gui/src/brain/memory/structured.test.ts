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

  it("never lets inferred claims overwrite confirmed facts and flags contradictions for resolution", () => {
    const store = new StructuredMemoryStore(memKv());
    const established = store.upsert({
      category: "preference",
      contextKey: "diet",
      content: "User is vegetarian",
      provenance: "confirmed",
      source: "user",
    });
    expect(established?.provenance).toBe("confirmed");

    // Incoming contradicting inferred claim must NOT overwrite content.
    const afterConflict = store.upsert({
      category: "preference",
      contextKey: "diet",
      content: "User eats meat on weekends",
      provenance: "inferred",
      source: "digest",
    });
    expect(afterConflict?.content).toBe("User is vegetarian");
    expect(afterConflict?.contradiction?.candidateContent).toBe("User eats meat on weekends");
    expect(store.pendingContradictions()).toHaveLength(1);

    // Prompt context must flag conflict explicitly and separate provenance.
    const ctx = store.promptContext("diet vegetarian");
    expect(ctx).toContain("CONFIRMED");
    expect(ctx).toContain("CONFLICT PENDING REVIEW");

    // Resolving with "keep" preserves original and clears conflict.
    expect(store.resolveContradiction(established!.id, "keep")).toBe(true);
    expect(store.pendingContradictions()).toHaveLength(0);
    expect(store.list("preference")[0].content).toBe("User is vegetarian");

    // Flag again and resolve with "replace" -> preserves old value in history.
    store.upsert({
      category: "preference",
      contextKey: "diet",
      content: "User is vegan now",
      provenance: "confirmed",
      source: "user",
    });
    const flagged = store.list("preference")[0];
    if (flagged.contradiction) {
      expect(store.resolveContradiction(flagged.id, "replace")).toBe(true);
    }
    const updated = store.list("preference")[0];
    expect(updated.content).toBe("User is vegan now");
    expect(updated.history?.length).toBeGreaterThan(0);
    expect(updated.history?.[updated.history.length - 1].content).toBe("User is vegetarian");
  });

  it("merges near-duplicates across different keys and supports explicit confirmation & project filtering", () => {
    const store = new StructuredMemoryStore(memKv());
    const inf = store.upsert({
      category: "project",
      contextKey: "astra_notes",
      content: "My project ASTRA targets Galaxy A33 on Android 16",
      provenance: "inferred",
      project: "ASTRA",
    });
    const dup = store.upsert({
      category: "project",
      contextKey: "phone_target_other_key",
      content: "Project ASTRA targets Galaxy A33 on Android 16",
      provenance: "inferred",
    });
    expect(store.list("project")).toHaveLength(1);
    expect(dup?.id).toBe(inf?.id);
    expect(dup?.reinforcementCount).toBe(2);

    expect(store.promptContext("ASTRA Galaxy")).toContain("INFERRED (unconfirmed)");
    expect(store.confirm(inf!.id)).toBe(true);
    expect(store.list({ project: "astra" })[0].provenance).toBe("confirmed");
    expect(store.promptContext("ASTRA Galaxy")).toContain("CONFIRMED");
  });
});

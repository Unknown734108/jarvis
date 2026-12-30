import { describe, expect, it } from "vitest";
import { PersistentStore, keywordRank } from "./store";

describe("keywordRank", () => {
  const facts = [
    "User's favorite coffee is a flat white",
    "User works as a software engineer",
    "User has a dog named Biscuit",
    "User lives in Mumbai",
    "User prefers dark mode everywhere",
  ];

  it("ranks facts sharing keywords with the query above unrelated ones", () => {
    const top = keywordRank("what coffee do I like", facts, 2);
    expect(top[0]).toBe(facts[0]);
  });

  it("returns all facts unranked when nothing overlaps at all", () => {
    const top = keywordRank("xyzzy quux plugh", facts, 2);
    expect(top).toEqual(facts);
  });

  it("returns all facts unranked when the query has no non-stopword tokens", () => {
    const top = keywordRank("what is the", facts, 2);
    expect(top).toEqual(facts);
  });

  it("respects the k limit", () => {
    const top = keywordRank("user", facts, 2);
    expect(top.length).toBe(2);
  });
});

describe("PersistentStore facts()", () => {
  it("remembers and returns facts unranked below the ranking threshold", async () => {
    const store = new PersistentStore();
    await store.remember("User likes tea");
    await store.remember("User owns a bicycle");
    const facts = await store.facts("tea");
    // Below the 5-fact threshold — always returns everything, unranked.
    expect(facts).toEqual(["User likes tea", "User owns a bicycle"]);
  });

  it("keyword-ranks once there are enough facts and no Vertex creds are given", async () => {
    const store = new PersistentStore();
    await store.remember("User's favorite coffee is a flat white");
    await store.remember("User works as a software engineer");
    await store.remember("User has a dog named Biscuit");
    await store.remember("User lives in Mumbai");
    await store.remember("User prefers dark mode everywhere");
    const facts = await store.facts("what coffee do I like");
    expect(facts[0]).toBe("User's favorite coffee is a flat white");
  });

  it("forget('everything') clears all facts", async () => {
    const store = new PersistentStore();
    await store.remember("fact one");
    await store.remember("fact two");
    await store.forget("everything");
    expect(await store.facts()).toEqual([]);
  });

  it("forget matches case-insensitively by substring", async () => {
    const store = new PersistentStore();
    await store.remember("User's favorite coffee is a flat white");
    await store.remember("User owns a bicycle");
    await store.forget("COFFEE");
    expect(await store.facts()).toEqual(["User owns a bicycle"]);
  });
});

describe("PersistentStore conversations & safe switching", () => {
  function memKv() {
    const map = new Map<string, string>();
    const kv = {
      map,
      failOnKey: null as string | null,
      failOnCount: -1,
      writes: 0,
      get: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
      set: (k: string, v: string) => {
        kv.writes++;
        if (kv.failOnKey === k || (kv.failOnCount >= 0 && kv.writes === kv.failOnCount)) {
          throw new Error("QuotaExceededError");
        }
        map.set(k, v);
      },
      remove: (k: string) => {
        map.delete(k);
      },
    };
    return kv;
  }

  it("switches between two conversations without losing either and pops restored thread from Recents", async () => {
    const kv = memKv();
    const store = new PersistentStore(kv);

    await store.remember("User loves synthwave");
    const chatAId = store.activeThreadId();
    await store.appendTurn({ role: "user", content: "Plan my Goa trip" });
    await store.appendTurn({ role: "assistant", content: "Here is a 3-day itinerary.", id: "msg_a1" });
    await store.archiveConversation();

    const chatBId = store.activeThreadId();
    expect(chatBId).not.toBe(chatAId);
    await store.appendTurn({ role: "user", content: "Draft an email to Sam" });
    await store.appendTurn({ role: "assistant", content: "Sure, here is the draft.", id: "msg_b1" });

    // Switch back to Chat A — Chat B must be archived, Chat A must leave Recents.
    expect(await store.restoreRecent(chatAId)).toBe(true);
    expect(store.activeThreadId()).toBe(chatAId);
    expect((await store.recentTurns()).map((t) => t.content)).toEqual([
      "Plan my Goa trip",
      "Here is a 3-day itinerary.",
    ]);
    let recents = await store.listRecents();
    expect(recents.map((r) => r.id)).toEqual([chatBId]);
    expect(recents[0].turns.map((t) => t.content)).toEqual([
      "Draft an email to Sam",
      "Sure, here is the draft.",
    ]);

    // Switch back to Chat B — Chat A returns to Recents, zero duplicates.
    expect(await store.restoreRecent(chatBId)).toBe(true);
    expect(store.activeThreadId()).toBe(chatBId);
    expect((await store.recentTurns()).map((t) => t.content)).toEqual([
      "Draft an email to Sam",
      "Sure, here is the draft.",
    ]);
    recents = await store.listRecents();
    expect(recents.map((r) => r.id)).toEqual([chatAId]);

    // Durable memory facts remain completely untouched.
    expect(await store.facts()).toEqual(["User loves synthwave"]);
  });

  it("prevents duplicate archive entries when archiving identical turns", async () => {
    const kv = memKv();
    const store = new PersistentStore(kv);

    await store.appendTurn({ role: "user", content: "Hello ASTRA" });
    await store.appendTurn({ role: "assistant", content: "ASTRA online." });
    await store.archiveConversation();
    // Re-add identical turns under a new active thread and archive again.
    await store.appendTurn({ role: "user", content: "Hello ASTRA" });
    await store.appendTurn({ role: "assistant", content: "ASTRA online." });
    await store.archiveConversation();

    const recents = await store.listRecents();
    expect(recents.length).toBe(1);
    expect(recents[0].title).toBe("Hello ASTRA");
  });

  it("handles missing, empty, or corrupted storage safely", async () => {
    const kv = memKv();
    kv.map.set("jarvis.android.turns.v1", "{not valid json");
    kv.map.set(
      "jarvis.android.recents.v1",
      JSON.stringify([
        null,
        { id: "bad_no_turns", title: "Broken", savedAt: 1, turns: "nope" },
        { id: "empty_turns", title: "Empty", savedAt: 1, turns: [] },
        { id: "dup", title: "Good", savedAt: 10, turns: [{ role: "user", content: "Hi" }] },
        { id: "dup", title: "Duplicate id", savedAt: 20, turns: [{ role: "user", content: "Hi2" }] },
      ]),
    );
    const store = new PersistentStore(kv);
    expect(await store.recentTurns()).toEqual([]);
    const recents = await store.listRecents();
    expect(recents.length).toBe(1);
    expect(recents[0].id).toBe("dup");
    expect(await store.restoreRecent("does_not_exist")).toBe(false);
    expect(await store.restoreRecent("")).toBe(false);
  });

  it("preserves active chat when localStorage fails during archive or restore", async () => {
    const kv = memKv();
    const store = new PersistentStore(kv);
    const idA = store.activeThreadId();
    await store.appendTurn({ role: "user", content: "Saved thread A" });
    await store.archiveConversation();

    const idB = store.activeThreadId();
    await store.appendTurn({ role: "user", content: "Important active chat B" });

    // Simulate quota failure writing Recents during archiveConversation.
    kv.failOnKey = "jarvis.android.recents.v1";
    await store.archiveConversation();
    expect(store.activeThreadId()).toBe(idB);
    expect((await store.recentTurns()).map((t) => t.content)).toEqual([
      "Important active chat B",
    ]);

    // Simulate quota failure writing Recents during restoreRecent.
    expect(await store.restoreRecent(idA)).toBe(false);
    expect(store.activeThreadId()).toBe(idB);
    expect((await store.recentTurns()).map((t) => t.content)).toEqual([
      "Important active chat B",
    ]);

    // Simulate failure on the second write (TURNS_KEY) during restoreRecent -> rolls back Recents.
    kv.failOnKey = "jarvis.android.turns.v1";
    expect(await store.restoreRecent(idA)).toBe(false);
    kv.failOnKey = null;
    expect(store.activeThreadId()).toBe(idB);
    expect((await store.recentTurns()).map((t) => t.content)).toEqual([
      "Important active chat B",
    ]);
    expect((await store.listRecents()).map((r) => r.id)).toEqual([idA]);
  });

  it("supports safe deletion and clears active thread rotation", async () => {
    const kv = memKv();
    const store = new PersistentStore(kv);
    const idA = store.activeThreadId();
    await store.appendTurn({ role: "user", content: "Thread A" });
    await store.archiveConversation();
    const idB = store.activeThreadId();
    await store.appendTurn({ role: "user", content: "Thread B" });
    await store.archiveConversation();

    await store.deleteRecent(idA);
    expect((await store.listRecents()).map((r) => r.id)).toEqual([idB]);
    await store.deleteRecent("missing");
    expect((await store.listRecents()).map((r) => r.id)).toEqual([idB]);

    const oldActive = store.activeThreadId();
    await store.clearConversation();
    expect(store.activeThreadId()).not.toBe(oldActive);

    await store.clearRecents();
    expect(await store.listRecents()).toEqual([]);
  });
});

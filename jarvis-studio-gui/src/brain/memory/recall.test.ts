import { describe, expect, it } from "vitest";
import { searchConversationContext, summarizeMemorySnapshot } from "./recall";
import type { StructuredMemoryRecord } from "./structured";

describe("memory recall & snapshot summary", () => {
  it("searches across active and archived conversations and ranks matches", () => {
    const now = 1_800_000_000_000;
    const hits = searchConversationContext(
      "Goa hotel booking",
      [{ role: "user", content: "What time is my flight?" }],
      [
        {
          id: "t1",
          title: "Goa trip",
          savedAt: now - 3600_000,
          turns: [
            { role: "user", content: "Remember my Goa hotel booking is at Taj Exotica" },
            { role: "assistant", content: "Noted your hotel booking." },
          ],
        },
        {
          id: "t2",
          title: "Groceries",
          savedAt: now - 1000,
          turns: [{ role: "user", content: "Buy milk and eggs" }],
        },
      ],
      { now },
    );
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].conversationId).toBe("t1");
    expect(hits[0].snippet).toContain("Taj Exotica");
  });

  it("summarizes provenance tiers, plain facts, and pending conflicts deterministically", () => {
    const sample = [
      {
        id: "m1",
        category: "preference",
        contextKey: "theme",
        content: "Prefers dark mode",
        source: "user",
        provenance: "confirmed",
        confidence: 0.9,
        reinforcementCount: 1,
        tags: [],
        createdAt: 1,
        updatedAt: 1,
        lastAccessedAt: 1,
      },
      {
        id: "m2",
        category: "fact",
        contextKey: "diet",
        content: "Vegetarian",
        source: "digest",
        provenance: "inferred",
        confidence: 0.55,
        reinforcementCount: 1,
        tags: [],
        createdAt: 1,
        updatedAt: 1,
        lastAccessedAt: 1,
        contradiction: {
          candidateContent: "Eats meat",
          candidateSource: "chat",
          candidateProvenance: "unverified",
          candidateConfidence: 0.35,
          detectedAt: 2,
        },
      },
    ] satisfies StructuredMemoryRecord[];

    const s = summarizeMemorySnapshot(sample, 4);
    expect(s.totalStructured).toBe(2);
    expect(s.totalPlainFacts).toBe(4);
    expect(s.conflictCount).toBe(1);
    expect(s.byProvenance.confirmed).toBe(1);
    expect(s.byProvenance.inferred).toBe(1);
    expect(s.summaryLine).toContain("1 conflict to review");
    expect(s.summaryLine).toContain("4 quick facts");
  });
});

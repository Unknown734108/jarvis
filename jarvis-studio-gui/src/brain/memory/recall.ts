/**
 * recall.ts — Zero-LLM cross-conversation context recall & deterministic memory
 * snapshot summarization for ASTRA Stage A (Track 1).
 */

import type { ChatMessage } from "../types";
import type { ArchivedThread } from "./store";
import type { StructuredMemoryCategory, StructuredMemoryRecord } from "./structured";
import type { MemoryProvenance } from "./contradictions";

export interface ConversationRecallHit {
  conversationId: string;
  title: string;
  role: ChatMessage["role"];
  snippet: string;
  savedAt: number;
  isActive: boolean;
  score: number;
}

export interface MemorySnapshotSummary {
  totalStructured: number;
  totalPlainFacts: number;
  conflictCount: number;
  byProvenance: Record<MemoryProvenance, number>;
  byCategory: Partial<Record<StructuredMemoryCategory, number>>;
  summaryLine: string;
}

const STOP = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "and",
  "or",
  "my",
  "me",
  "i",
  "you",
  "that",
  "this",
  "what",
  "did",
  "we",
  "about",
]);

function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (t) => t.length > 1 && !STOP.has(t),
  );
}

function makeSnippet(text: string, qTokens: Set<string>, maxLen = 180): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const lower = clean.toLowerCase();
  let firstIdx = -1;
  for (const tok of qTokens) {
    const idx = lower.indexOf(tok);
    if (idx >= 0 && (firstIdx < 0 || idx < firstIdx)) firstIdx = idx;
  }
  if (firstIdx < 0) return `${clean.slice(0, maxLen - 1)}…`;
  const start = Math.max(0, firstIdx - 45);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

/**
 * Search across the currently active conversation and archived threads without
 * invoking any cloud LLM. Returns highest-scoring matching turns first.
 */
export function searchConversationContext(
  query: string,
  activeTurns: ChatMessage[],
  archivedThreads: ArchivedThread[],
  opts: { activeId?: string; limit?: number; now?: number } = {},
): ConversationRecallHit[] {
  const qTokens = new Set(tokens(query));
  if (qTokens.size === 0) return [];
  const limit = Math.max(1, opts.limit ?? 6);
  const now = opts.now ?? Date.now();
  const hits: ConversationRecallHit[] = [];

  const scan = (
    conversationId: string,
    title: string,
    turns: ChatMessage[],
    savedAt: number,
    isActive: boolean,
  ) => {
    for (const turn of turns) {
      const text = (turn.display ?? turn.content ?? "").trim();
      if (!text || turn.role === "system" || turn.role === "tool") continue;
      const tSet = new Set(tokens(text));
      let overlap = 0;
      for (const q of qTokens) {
        if (tSet.has(q)) overlap++;
      }
      if (overlap === 0) continue;
      const coverage = overlap / qTokens.size;
      const ageDays = Math.max(0, (now - savedAt) / 86_400_000);
      const recency = isActive ? 1 : 1 / (1 + ageDays / 14);
      const score = coverage * 0.8 + recency * 0.2;
      hits.push({
        conversationId,
        title,
        role: turn.role,
        snippet: makeSnippet(text, qTokens),
        savedAt,
        isActive,
        score,
      });
    }
  };

  scan(opts.activeId || "active", "Current conversation", activeTurns || [], now, true);
  for (const thread of archivedThreads || []) {
    if (!thread?.turns?.length) continue;
    scan(thread.id, thread.title || "Saved conversation", thread.turns, thread.savedAt || 0, false);
  }

  return hits
    .sort((a, b) => b.score - a.score || b.savedAt - a.savedAt)
    .slice(0, limit);
}

/** Deterministic summary of current structured memories, plain facts, and conflicts. */
export function summarizeMemorySnapshot(
  records: StructuredMemoryRecord[],
  plainFactsCount = 0,
): MemorySnapshotSummary {
  const byProvenance: Record<MemoryProvenance, number> = {
    confirmed: 0,
    instruction: 0,
    inferred: 0,
    unverified: 0,
  };
  const byCategory: Partial<Record<StructuredMemoryCategory, number>> = {};
  let conflictCount = 0;

  for (const r of records) {
    const prov: MemoryProvenance = r.provenance ?? "confirmed";
    byProvenance[prov] = (byProvenance[prov] ?? 0) + 1;
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    if (r.contradiction) conflictCount++;
  }

  const parts: string[] = [];
  if (records.length === 0 && plainFactsCount === 0) {
    return {
      totalStructured: 0,
      totalPlainFacts: 0,
      conflictCount: 0,
      byProvenance,
      byCategory,
      summaryLine: "No saved long-term memories yet.",
    };
  }
  if (records.length > 0) parts.push(`${records.length} structured`);
  if (byProvenance.confirmed > 0) parts.push(`${byProvenance.confirmed} confirmed`);
  if (byProvenance.instruction > 0) parts.push(`${byProvenance.instruction} instruction${byProvenance.instruction === 1 ? "" : "s"}`);
  if (byProvenance.inferred > 0) parts.push(`${byProvenance.inferred} inferred`);
  if (byProvenance.unverified > 0) parts.push(`${byProvenance.unverified} unverified`);
  if (conflictCount > 0) parts.push(`${conflictCount} conflict${conflictCount === 1 ? "" : "s"} to review`);
  if (plainFactsCount > 0) parts.push(`${plainFactsCount} quick fact${plainFactsCount === 1 ? "" : "s"}`);

  return {
    totalStructured: records.length,
    totalPlainFacts: plainFactsCount,
    conflictCount,
    byProvenance,
    byCategory,
    summaryLine: parts.join(" · "),
  };
}

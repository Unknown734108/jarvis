/**
 * ASTRA Structured Long-Term Memory & App Quirks Ledger.
 *
 * Extends the existing flat string[] fact store (`memory/store.ts`) without
 * altering its shape or breaking PC sync. Design inspired by Orbital's
 * HindsightContracts.kt & AppQuirksLedger.kt (MIT) plus clean-room secret
 * redaction before persistence.
 */

import { makeKV, readJson, writeJson, type KV } from "./store";
import { containsSensitiveSecret, redactSensitiveText } from "../safety";

export type StructuredMemoryCategory =
  | "preference"
  | "fact"
  | "person"
  | "project"
  | "decision"
  | "app_quirk"
  | "habit"
  | "procedure";

export interface StructuredMemoryRecord {
  id: string;
  category: StructuredMemoryCategory;
  contextKey: string;
  content: string;
  source: string;
  confidence: number;
  reinforcementCount: number;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number;
  expiresAt?: number;
}

export interface ScoredMemory {
  record: StructuredMemoryRecord;
  score: number;
}

export interface UpsertMemoryInput {
  category: StructuredMemoryCategory;
  contextKey: string;
  content: string;
  source?: string;
  confidence?: number;
  tags?: string[];
  expiresAt?: number;
}

export interface AppQuirkRecord {
  packageName: string;
  failedAction: string;
  workaround: string;
  occurrenceCount: number;
  lastObservedAt: number;
}

const STRUCTURED_KEY = "jarvis.astra.memory.structured.v1";
const QUIRKS_KEY = "jarvis.astra.memory.app_quirks.v1";
const MAX_RECORDS = 500;
const MAX_QUIRKS = 150;

const STOPWORDS = new Set([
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
  "my",
  "me",
  "i",
  "you",
  "and",
  "or",
  "that",
  "this",
  "what",
  "who",
  "where",
  "when",
  "how",
]);

function normalizeKey(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
}

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
}

function clampConfidence(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0.85;
  return Math.max(0.05, Math.min(1, v));
}

export class StructuredMemoryStore {
  private kv: KV;

  constructor(kv?: KV) {
    this.kv = kv ?? makeKV();
  }

  private loadRecords(now = Date.now()): StructuredMemoryRecord[] {
    const raw = readJson<unknown>(this.kv, STRUCTURED_KEY, []);
    if (!Array.isArray(raw)) return [];
    return (raw as StructuredMemoryRecord[]).filter(
      (r) =>
        r &&
        typeof r.id === "string" &&
        typeof r.content === "string" &&
        (!r.expiresAt || r.expiresAt > now),
    );
  }

  private saveRecords(records: StructuredMemoryRecord[]): boolean {
    const trimmed = records
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_RECORDS);
    return writeJson(this.kv, STRUCTURED_KEY, trimmed);
  }

  /**
   * Insert or reinforce a typed memory record. Rejects raw credentials/OTPs/cards
   * so sensitive secrets are never stored in long-term memory.
   */
  upsert(input: UpsertMemoryInput, now = Date.now()): StructuredMemoryRecord | null {
    const content = input.content.trim();
    const contextKey = normalizeKey(input.contextKey);
    if (!content || !contextKey) return null;
    if (containsSensitiveSecret(content)) {
      return null;
    }

    const records = this.loadRecords(now);
    const existing = records.find(
      (r) => r.category === input.category && r.contextKey === contextKey,
    );
    const tags = Array.from(
      new Set((input.tags ?? []).map((t) => normalizeKey(t)).filter(Boolean)),
    ).slice(0, 12);

    if (existing) {
      existing.content = content.slice(0, 1000);
      existing.source = (input.source ?? existing.source).slice(0, 60);
      existing.confidence = Math.max(existing.confidence, clampConfidence(input.confidence));
      existing.reinforcementCount += 1;
      existing.tags = Array.from(new Set([...existing.tags, ...tags])).slice(0, 12);
      existing.updatedAt = now;
      existing.lastAccessedAt = now;
      if (input.expiresAt !== undefined) existing.expiresAt = input.expiresAt;
      return this.saveRecords(records) ? { ...existing } : null;
    }

    const created: StructuredMemoryRecord = {
      id: `mem_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      category: input.category,
      contextKey,
      content: content.slice(0, 1000),
      source: (input.source ?? "user").slice(0, 60),
      confidence: clampConfidence(input.confidence),
      reinforcementCount: 1,
      tags,
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    };
    records.push(created);
    return this.saveRecords(records) ? { ...created } : null;
  }

  /** Replace an existing record's content while preserving provenance history. */
  correct(id: string, newContent: string, source = "user_correction", now = Date.now()): boolean {
    const clean = newContent.trim();
    if (!clean || containsSensitiveSecret(clean)) return false;
    const records = this.loadRecords(now);
    const hit = records.find((r) => r.id === id);
    if (!hit) return false;
    hit.content = clean.slice(0, 1000);
    hit.source = source.slice(0, 60);
    hit.confidence = 1;
    hit.updatedAt = now;
    hit.lastAccessedAt = now;
    return this.saveRecords(records);
  }

  remove(id: string): boolean {
    const records = this.loadRecords();
    const kept = records.filter((r) => r.id !== id);
    if (kept.length === records.length) return false;
    return this.saveRecords(kept);
  }

  list(category?: StructuredMemoryCategory): StructuredMemoryRecord[] {
    const all = this.loadRecords();
    const filtered = category ? all.filter((r) => r.category === category) : all;
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Weighted search combining keyword overlap, tags, confidence, reinforcement, and recency. */
  search(
    query: string,
    opts: { category?: StructuredMemoryCategory; limit?: number; now?: number } = {},
  ): ScoredMemory[] {
    const now = opts.now ?? Date.now();
    const limit = Math.max(1, opts.limit ?? 8);
    const qTokens = new Set(tokenize(query));
    const records = this.list(opts.category);
    if (!records.length) return [];

    const scored: ScoredMemory[] = records
      .map((record) => {
        const hayTokens = tokenize(`${record.contextKey} ${record.content} ${record.tags.join(" ")}`);
        let overlap = 0;
        if (qTokens.size > 0) {
          const uniqueHits = new Set(hayTokens.filter((t) => qTokens.has(t)));
          overlap = uniqueHits.size / qTokens.size;
        }
        const ageDays = Math.max(0, (now - record.lastAccessedAt) / 86_400_000);
        const recency = 1 / (1 + ageDays / 30);
        const reinforcement = Math.min(1, Math.log1p(record.reinforcementCount) / 3);
        const score =
          qTokens.size > 0
            ? overlap * 0.6 + record.confidence * 0.2 + recency * 0.1 + reinforcement * 0.1
            : record.confidence * 0.4 + recency * 0.35 + reinforcement * 0.25;
        return { record, score };
      })
      .filter((item) => qTokens.size === 0 || item.score > 0.2)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored;
  }

  /** Sync plain string[] facts into structured memory without losing existing items. */
  importPlainFacts(facts: string[], source = "legacy_facts"): number {
    let imported = 0;
    for (const fact of facts) {
      const clean = fact.trim();
      if (!clean || containsSensitiveSecret(clean)) continue;
      const key = normalizeKey(clean.slice(0, 64));
      if (this.upsert({ category: "fact", contextKey: key, content: clean, source })) {
        imported += 1;
      }
    }
    return imported;
  }

  /** Record a learned UI automation quirk for an Android package. */
  recordAppQuirk(
    packageName: string,
    failedAction: string,
    workaround: string,
    now = Date.now(),
  ): AppQuirkRecord | null {
    const pkg = packageName.trim().toLowerCase();
    const act = failedAction.trim();
    const fix = redactSensitiveText(workaround.trim());
    if (!pkg || !act || !fix) return null;

    const raw = readJson<unknown>(this.kv, QUIRKS_KEY, []);
    const quirks = Array.isArray(raw) ? (raw as AppQuirkRecord[]) : [];
    const hit = quirks.find(
      (q) =>
        q.packageName.toLowerCase() === pkg && q.failedAction.toLowerCase() === act.toLowerCase(),
    );
    if (hit) {
      hit.workaround = fix.slice(0, 400);
      hit.occurrenceCount += 1;
      hit.lastObservedAt = now;
      writeJson(this.kv, QUIRKS_KEY, quirks.slice(-MAX_QUIRKS));
      return { ...hit };
    }
    const created: AppQuirkRecord = {
      packageName: pkg,
      failedAction: act.slice(0, 120),
      workaround: fix.slice(0, 400),
      occurrenceCount: 1,
      lastObservedAt: now,
    };
    quirks.push(created);
    writeJson(this.kv, QUIRKS_KEY, quirks.slice(-MAX_QUIRKS));
    return { ...created };
  }

  quirksForPackage(packageName: string): AppQuirkRecord[] {
    const pkg = packageName.trim().toLowerCase();
    const raw = readJson<unknown>(this.kv, QUIRKS_KEY, []);
    if (!Array.isArray(raw)) return [];
    return (raw as AppQuirkRecord[])
      .filter((q) => q.packageName.toLowerCase() === pkg)
      .sort((a, b) => b.occurrenceCount - a.occurrenceCount);
  }

  promptContext(query: string, limit = 5): string {
    const hits = this.search(query, { limit });
    if (!hits.length) return "";
    return hits
      .map((h) => `[${h.record.category}] ${h.record.content}`)
      .join("\n");
  }

  exportJson(): string {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: Date.now(),
        records: this.list(),
        appQuirks: readJson<AppQuirkRecord[]>(this.kv, QUIRKS_KEY, []),
      },
      null,
      2,
    );
  }

  clearAll(): void {
    this.kv.remove(STRUCTURED_KEY);
    this.kv.remove(QUIRKS_KEY);
  }
}

export const sharedStructuredMemory = new StructuredMemoryStore();

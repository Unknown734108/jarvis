/**
 * ASTRA Structured Long-Term Memory & App Quirks Ledger.
 *
 * Extends the existing flat string[] fact store (`memory/store.ts`) without
 * altering its shape or breaking PC sync. Phase 3 Stage A adds:
 *   - provenance tiers: confirmed | instruction | inferred | unverified
 *   - duplicate & near-duplicate merging (never silently piles up copies)
 *   - non-destructive contradiction flagging & explicit resolution
 *   - bounded revision history on correction/replacement
 *   - tombstone protection on legacy fact imports
 *   - project scoping and observer notifications
 */

import { factKey, factTombstones, makeKV, readJson, writeJson, type KV } from "./store";
import { containsSensitiveSecret, redactSensitiveText } from "../safety";
import {
  canAutoOverwrite,
  classifyMemoryRelation,
  provenanceRank,
  type MemoryProvenance,
} from "./contradictions";

export type { MemoryProvenance };

export type StructuredMemoryCategory =
  | "preference"
  | "fact"
  | "person"
  | "project"
  | "decision"
  | "app_quirk"
  | "habit"
  | "procedure";

export interface MemoryRevision {
  content: string;
  source: string;
  provenance: MemoryProvenance;
  changedAt: number;
  reason: "correction" | "refinement" | "conflict_replaced";
}

export interface MemoryContradiction {
  candidateContent: string;
  candidateSource: string;
  candidateProvenance: MemoryProvenance;
  candidateConfidence: number;
  detectedAt: number;
}

export interface StructuredMemoryRecord {
  id: string;
  category: StructuredMemoryCategory;
  contextKey: string;
  content: string;
  source: string;
  provenance: MemoryProvenance;
  confidence: number;
  reinforcementCount: number;
  tags: string[];
  project?: string;
  createdAt: number;
  updatedAt: number;
  lastAccessedAt: number;
  expiresAt?: number;
  history?: MemoryRevision[];
  contradiction?: MemoryContradiction;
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
  provenance?: MemoryProvenance;
  confidence?: number;
  tags?: string[];
  project?: string;
  expiresAt?: number;
  /** Explicitly allow replacing an existing equal/lower provenance entry. Never bypasses secret guard. */
  allowOverwrite?: boolean;
}

export interface MemoryListFilter {
  category?: StructuredMemoryCategory;
  provenance?: MemoryProvenance;
  project?: string;
  onlyConflicts?: boolean;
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
const MAX_HISTORY = 5;

const VALID_PROVENANCE = new Set<MemoryProvenance>([
  "confirmed",
  "instruction",
  "inferred",
  "unverified",
]);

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

function normalizeProvenance(raw: unknown, fallback: MemoryProvenance = "confirmed"): MemoryProvenance {
  return typeof raw === "string" && VALID_PROVENANCE.has(raw as MemoryProvenance)
    ? (raw as MemoryProvenance)
    : fallback;
}

function clampConfidence(v: unknown, provenance: MemoryProvenance = "confirmed"): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    if (provenance === "instruction") return 1;
    if (provenance === "confirmed") return 0.9;
    if (provenance === "inferred") return 0.55;
    return 0.35;
  }
  return Math.max(0.05, Math.min(1, v));
}

function pushRevision(
  record: StructuredMemoryRecord,
  changedAt: number,
  reason: MemoryRevision["reason"],
): void {
  const prev: MemoryRevision = {
    content: record.content,
    source: record.source,
    provenance: record.provenance ?? "confirmed",
    changedAt,
    reason,
  };
  record.history = [...(record.history ?? []), prev].slice(-MAX_HISTORY);
}

export class StructuredMemoryStore {
  private kv: KV;
  private listeners = new Set<() => void>();

  constructor(kv?: KV) {
    this.kv = kv ?? makeKV();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* observers must never break persistence */
      }
    }
  }

  private loadRecords(now = Date.now()): StructuredMemoryRecord[] {
    const raw = readJson<unknown>(this.kv, STRUCTURED_KEY, []);
    if (!Array.isArray(raw)) return [];
    const out: StructuredMemoryRecord[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const r = item as StructuredMemoryRecord;
      if (typeof r.id !== "string" || typeof r.content !== "string") continue;
      if (r.expiresAt && r.expiresAt <= now) continue;
      out.push({
        ...r,
        provenance: normalizeProvenance(r.provenance, "confirmed"),
        tags: Array.isArray(r.tags) ? r.tags.filter((t) => typeof t === "string") : [],
      });
    }
    return out;
  }

  private saveRecords(records: StructuredMemoryRecord[]): boolean {
    const trimmed = records
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_RECORDS);
    const ok = writeJson(this.kv, STRUCTURED_KEY, trimmed);
    if (ok) this.emit();
    return ok;
  }

  /**
   * Insert or reinforce a typed memory record.
   * - Rejects raw credentials/OTPs/cards.
   * - Merges exact and near-duplicate entries cleanly.
   * - Never silently overwrites established memories with contradictions or lower-provenance guesses.
   */
  upsert(input: UpsertMemoryInput, now = Date.now()): StructuredMemoryRecord | null {
    const content = input.content.trim();
    const contextKey = normalizeKey(input.contextKey);
    if (!content || !contextKey) return null;
    if (containsSensitiveSecret(content)) {
      return null;
    }

    const provenance = normalizeProvenance(input.provenance, "confirmed");
    const confidence = clampConfidence(input.confidence, provenance);
    const source = (input.source ?? (provenance === "inferred" ? "inference" : "user")).slice(0, 60);
    const project = input.project ? normalizeKey(input.project) : undefined;
    const tags = Array.from(
      new Set((input.tags ?? []).map((t) => normalizeKey(t)).filter(Boolean)),
    ).slice(0, 12);

    const records = this.loadRecords(now);
    const sameKeyHit = records.find(
      (r) => r.category === input.category && r.contextKey === contextKey,
    );
    const nearDupHit = !sameKeyHit
      ? records.find((r) => {
          if (r.category !== input.category) return false;
          const rel = classifyMemoryRelation(r.content, content, false);
          return rel === "exact" || rel === "duplicate" || rel === "contradiction";
        })
      : undefined;
    const existing = sameKeyHit ?? nearDupHit;

    if (existing) {
      const relation = classifyMemoryRelation(existing.content, content, Boolean(sameKeyHit));
      existing.tags = Array.from(new Set([...existing.tags, ...tags])).slice(0, 12);
      if (project && !existing.project) existing.project = project;
      if (input.expiresAt !== undefined) existing.expiresAt = input.expiresAt;
      existing.lastAccessedAt = now;

      if (relation === "exact" || relation === "duplicate") {
        existing.reinforcementCount += 1;
        existing.confidence = Math.max(existing.confidence, confidence);
        // Promote provenance only when explicitly stronger (e.g. user confirms an inferred note).
        if (provenanceRank(provenance) > provenanceRank(existing.provenance)) {
          existing.provenance = provenance;
          existing.source = source;
        }
        existing.updatedAt = now;
        return this.saveRecords(records) ? { ...existing } : null;
      }

      const allowedOverwrite =
        input.allowOverwrite === true &&
        provenanceRank(provenance) >= provenanceRank(existing.provenance);
      const shouldOverwrite =
        allowedOverwrite || canAutoOverwrite(existing.provenance, provenance, relation);

      if (!shouldOverwrite) {
        // Preserve established memory content intact; surface conflict for explicit review.
        existing.contradiction = {
          candidateContent: content.slice(0, 1000),
          candidateSource: source,
          candidateProvenance: provenance,
          candidateConfidence: confidence,
          detectedAt: now,
        };
        existing.updatedAt = now;
        return this.saveRecords(records) ? { ...existing } : null;
      }

      pushRevision(existing, now, "refinement");
      existing.content = content.slice(0, 1000);
      existing.source = source;
      existing.provenance = provenance;
      existing.confidence = Math.max(existing.confidence, confidence);
      existing.reinforcementCount += 1;
      existing.contradiction = undefined;
      existing.updatedAt = now;
      return this.saveRecords(records) ? { ...existing } : null;
    }

    const created: StructuredMemoryRecord = {
      id: `mem_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      category: input.category,
      contextKey,
      content: content.slice(0, 1000),
      source,
      provenance,
      confidence,
      reinforcementCount: 1,
      tags,
      ...(project ? { project } : {}),
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: now,
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    };
    records.push(created);
    return this.saveRecords(records) ? { ...created } : null;
  }

  /** Explicitly confirm an inferred or unverified memory without changing its content. */
  confirm(id: string, now = Date.now()): boolean {
    const records = this.loadRecords(now);
    const hit = records.find((r) => r.id === id);
    if (!hit) return false;
    if (hit.provenance !== "instruction") hit.provenance = "confirmed";
    hit.confidence = 1;
    hit.updatedAt = now;
    hit.lastAccessedAt = now;
    return this.saveRecords(records);
  }

  /** Resolve a flagged contradiction by keeping the existing memory or replacing it with the candidate. */
  resolveContradiction(id: string, decision: "keep" | "replace", now = Date.now()): boolean {
    const records = this.loadRecords(now);
    const hit = records.find((r) => r.id === id);
    if (!hit || !hit.contradiction) return false;
    if (decision === "replace") {
      const cand = hit.contradiction;
      if (containsSensitiveSecret(cand.candidateContent)) {
        hit.contradiction = undefined;
        return this.saveRecords(records);
      }
      pushRevision(hit, now, "conflict_replaced");
      hit.content = cand.candidateContent;
      hit.source = cand.candidateSource;
      hit.provenance = cand.candidateProvenance;
      hit.confidence = cand.candidateConfidence;
      hit.reinforcementCount += 1;
    }
    hit.contradiction = undefined;
    hit.updatedAt = now;
    hit.lastAccessedAt = now;
    return this.saveRecords(records);
  }

  /** Replace an existing record's content while preserving provenance history. */
  correct(id: string, newContent: string, source = "user_correction", now = Date.now()): boolean {
    const clean = newContent.trim();
    if (!clean || containsSensitiveSecret(clean)) return false;
    const records = this.loadRecords(now);
    const hit = records.find((r) => r.id === id);
    if (!hit) return false;
    pushRevision(hit, now, "correction");
    hit.content = clean.slice(0, 1000);
    hit.source = source.slice(0, 60);
    if (hit.provenance !== "instruction") hit.provenance = "confirmed";
    hit.confidence = 1;
    hit.contradiction = undefined;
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

  pendingContradictions(): StructuredMemoryRecord[] {
    return this.list({ onlyConflicts: true });
  }

  list(filter?: StructuredMemoryCategory | MemoryListFilter): StructuredMemoryRecord[] {
    const all = this.loadRecords();
    const opts: MemoryListFilter =
      typeof filter === "string" ? { category: filter } : filter ?? {};
    const projectNorm = opts.project ? normalizeKey(opts.project) : undefined;
    const filtered = all.filter((r) => {
      if (opts.category && r.category !== opts.category) return false;
      if (opts.provenance && r.provenance !== opts.provenance) return false;
      if (projectNorm && r.project !== projectNorm) return false;
      if (opts.onlyConflicts && !r.contradiction) return false;
      return true;
    });
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Weighted search combining keyword overlap, tags, project, provenance, reinforcement, and recency. */
  search(
    query: string,
    opts: {
      category?: StructuredMemoryCategory;
      provenance?: MemoryProvenance;
      project?: string;
      limit?: number;
      now?: number;
    } = {},
  ): ScoredMemory[] {
    const now = opts.now ?? Date.now();
    const limit = Math.max(1, opts.limit ?? 8);
    const qTokens = new Set(tokenize(query));
    const records = this.list({
      category: opts.category,
      provenance: opts.provenance,
      project: opts.project,
    });
    if (!records.length) return [];

    const scored: ScoredMemory[] = records
      .map((record) => {
        const hayTokens = tokenize(
          `${record.contextKey} ${record.project ?? ""} ${record.content} ${record.tags.join(" ")}`,
        );
        let overlap = 0;
        if (qTokens.size > 0) {
          const uniqueHits = new Set(hayTokens.filter((t) => qTokens.has(t)));
          overlap = uniqueHits.size / qTokens.size;
        }
        const ageDays = Math.max(0, (now - record.lastAccessedAt) / 86_400_000);
        const recency = 1 / (1 + ageDays / 30);
        const reinforcement = Math.min(1, Math.log1p(record.reinforcementCount) / 3);
        const provBoost = provenanceRank(record.provenance) / 4;
        const score =
          qTokens.size > 0
            ? overlap * 0.55 +
              record.confidence * 0.15 +
              provBoost * 0.1 +
              recency * 0.1 +
              reinforcement * 0.1
            : provBoost * 0.25 + record.confidence * 0.3 + recency * 0.25 + reinforcement * 0.2;
        return { record, score };
      })
      .filter((item) => qTokens.size === 0 || item.score > 0.22)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored;
  }

  /** Sync plain string[] facts into structured memory without reviving forgotten tombstones. */
  importPlainFacts(facts: string[], source = "legacy_facts"): number {
    const gone = factTombstones();
    let imported = 0;
    for (const fact of facts) {
      const clean = fact.trim();
      if (!clean || containsSensitiveSecret(clean)) continue;
      if (gone[factKey(clean)]) continue;
      const key = normalizeKey(clean.slice(0, 64));
      if (
        this.upsert({
          category: "fact",
          contextKey: key,
          content: clean,
          source,
          provenance: "confirmed",
        })
      ) {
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

  /** Build provenance-labelled prompt context so guesses are never treated as established facts. */
  promptContext(query: string, limit = 5): string {
    const hits = this.search(query, { limit });
    if (!hits.length) return "";
    return hits
      .map(({ record: r }) => {
        const provLabel =
          r.provenance === "instruction"
            ? "INSTRUCTION"
            : r.provenance === "inferred"
              ? "INFERRED (unconfirmed)"
              : r.provenance === "unverified"
                ? "UNVERIFIED"
                : "CONFIRMED";
        const conflictNote = r.contradiction ? " [CONFLICT PENDING REVIEW]" : "";
        return `[${provLabel} · ${r.category}] ${r.content}${conflictNote}`;
      })
      .join("\n");
  }

  exportJson(): string {
    return JSON.stringify(
      {
        version: 2,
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
    this.emit();
  }
}

export const sharedStructuredMemory = new StructuredMemoryStore();

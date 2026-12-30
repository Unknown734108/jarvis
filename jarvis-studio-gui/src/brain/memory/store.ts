/**
 * On-device memory + conversation history.
 *
 * Port of `reference/python-backend-spec/memory_store.py`. The LOGIC ports directly;
 * only the STORAGE backend changes: the Python version writes JSON files in an
 * app-data dir, the Android version persists to the WebView's `localStorage` (the
 * phone's app-private storage — survives relaunch). If storage is unavailable
 * (blocked, or a non-DOM dev context) it transparently falls back to in-memory, so
 * the brain still runs.
 *
 * Two things live here (as in the Python brain):
 *   1. durable FACTS about the user (remember/forget),
 *   2. CONVERSATION history (recent turns, archived "Recents").
 * (Playbooks live in ./playbooks.ts — a separate small store, not part of this class.)
 *
 * Context tuning carried from project memory: store ~40 turns, keep replies clipped
 * to ~2800 chars so a long answer can't blow up the persisted history.
 */

import type { ChatMessage, ToolResult } from "../types";

export interface MemoryStore {
  // ── Durable facts ──
  remember(text: string, saJson?: string): Promise<ToolResult>;
  forget(text: string): Promise<ToolResult>;
  facts(query?: string, saJson?: string): Promise<string[]>;
  /** Every fact with when it was learned (ms; absent for facts older than the
   *  timestamps) — for the Memory view. */
  listFacts(): Promise<Array<{ text: string; ts?: number }>>;
  /** Forget exactly this fact — never a substring twin (the Memory view's Forget). */
  deleteFact(text: string): Promise<ToolResult>;

  // ── Conversation history ──
  /** The recent turns to send to the model (clipped). */
  recentTurns(limit?: number): Promise<ChatMessage[]>;
  appendTurn(message: ChatMessage): Promise<void>;
  /** "New chat" archives; voice "clear" destroys (mirrors S39 behaviour). */
  archiveConversation(): Promise<void>;
  clearConversation(): Promise<ToolResult>;
  /** Saved threads for the chat Recents drawer. */
  listRecents(): Promise<ArchivedThread[]>;
  loadRecent(id: string): Promise<ChatMessage[] | null>;
  deleteRecent(id: string): Promise<void>;
  clearRecents(): Promise<void>;
  /** Restore a saved thread as the active conversation, archiving the current one safely. */
  restoreRecent(id: string): Promise<boolean>;
  /** Stable identifier of the currently active conversation thread. */
  activeThreadId(): string;
}

const FACTS_KEY = "jarvis.android.facts.v1";
/** fact text → when it was learned. Separate from FACTS_KEY so the fact list keeps
 *  its plain string[] shape (recall, prompts and existing installs all read it). */
const FACT_TIMES_KEY = "jarvis.android.facts.at.v1";
/** fact key → when it was forgotten (ms). Tombstones, so a fact forgotten here doesn't
 *  come back from the PC (memory/sync.ts). */
const FACT_GONE_KEY = "jarvis.android.facts.gone.v1";
const GONE_KEEP_MS = 90 * 86_400_000;
const TURNS_KEY = "jarvis.android.turns.v1";
const RECENTS_KEY = "jarvis.android.recents.v1";
const ACTIVE_THREAD_KEY = "jarvis.android.active_thread.v1";

const MAX_TURNS = 40; // store ~40 turns (project context-tuning note)
const CLIP_CHARS = 2800; // clip a single turn's content before persisting
const MAX_RECENTS = 30; // cap the archived "Recents" list

/** Minimal string KV — localStorage when available, else an in-process Map. */
export interface KV {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export function makeKV(): KV {
  try {
    if (typeof localStorage !== "undefined") {
      const probe = "__jarvis_probe__";
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      return {
        get: (k) => localStorage.getItem(k),
        set: (k, v) => localStorage.setItem(k, v),
        remove: (k) => localStorage.removeItem(k),
      };
    }
  } catch {
    /* storage blocked (private mode / no DOM) — fall through to memory */
  }
  const mem = new Map<string, string>();
  return {
    get: (k) => (mem.has(k) ? (mem.get(k) as string) : null),
    set: (k, v) => {
      mem.set(k, v);
    },
    remove: (k) => {
      mem.delete(k);
    },
  };
}

export function readJson<T>(kv: KV, key: string, fallback: T): T {
  try {
    const raw = kv.get(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Persist `value`. Returns FALSE when the write failed (quota exceeded, storage
 *  blocked, unserialisable value) so callers that report success to the user can
 *  tell the truth. Callers that genuinely don't care may ignore the result. */
export function writeJson(kv: KV, key: string, value: unknown): boolean {
  try {
    kv.set(key, JSON.stringify(value));
    return true;
  } catch {
    /* quota / serialization failure — the caller decides whether it matters */
    return false;
  }
}

/** Dynamically import vectorStore.ts and run `fn`, swallowing any failure. */
async function withVectorStore<T>(
  fn: (mod: typeof import("./vectorStore")) => Promise<T> | T,
  onError?: (e: unknown) => void,
): Promise<T | undefined> {
  try {
    const mod = await import("./vectorStore");
    return await fn(mod);
  } catch (e) {
    onError?.(e);
    return undefined;
  }
}

function clip(text: string): string {
  return text.length > CLIP_CHARS ? text.slice(0, CLIP_CHARS) + "…" : text;
}

// Filtered out of both sides before scoring so common words (the, a, is, what)
// don't drown out genuine keyword overlap.
const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "i",
  "me",
  "my",
  "you",
  "your",
  "he",
  "she",
  "it",
  "we",
  "they",
  "them",
  "and",
  "or",
  "but",
  "if",
  "of",
  "at",
  "by",
  "for",
  "with",
  "about",
  "to",
  "from",
  "in",
  "on",
  "up",
  "down",
  "out",
  "so",
  "than",
  "that",
  "this",
  "these",
  "those",
  "what",
  "when",
  "where",
  "who",
  "how",
  "do",
  "does",
  "did",
  "can",
  "could",
  "will",
  "would",
  "should",
  "just",
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter(
    (w) => w.length > 1 && !STOPWORDS.has(w),
  );
}

/**
 * Embeddings-free fact ranker for tiers without Vertex (no semantic search
 * available). Scores each fact by how many distinct query keywords it shares and
 * returns the top K. Falls back to `facts` unranked when nothing overlaps at all —
 * better to hand over everything than to arbitrarily drop facts the ranker has no
 * real signal about.
 */
export function keywordRank(query: string, facts: string[], k = 3): string[] {
  const qWords = new Set(tokenize(query));
  if (qWords.size === 0) return facts;
  const scored = facts.map((f) => ({ f, score: tokenize(f).filter((w) => qWords.has(w)).length }));
  if (!scored.some((s) => s.score > 0)) return facts;
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map((s) => s.f);
}

export interface ArchivedThread {
  id: string;
  title: string;
  savedAt: number;
  turns: ChatMessage[];
}

/** A fact's identity across devices: its text, lower-cased, spacing collapsed, no
 *  trailing full stop. Mirrors the desktop's memory_sync.fact_key. */
export function factKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[ .!]+$/, "")
    .slice(0, 300);
}

const goneKv = makeKV();

/** Forgotten facts (key → ms), for memory/sync.ts. */
export function factTombstones(): Record<string, number> {
  return readJson<Record<string, number>>(goneKv, FACT_GONE_KEY, {});
}

/** Record (or with `at` 0, clear) a forgotten fact. Old tombstones age out. */
export function markFactGone(keys: string[], at: number = Date.now()): void {
  const gone = factTombstones();
  for (const k of keys) {
    if (!k) continue;
    if (at) gone[k] = Math.max(gone[k] ?? 0, at);
    else delete gone[k];
  }
  const cutoff = Date.now() - GONE_KEEP_MS;
  const kept = Object.entries(gone)
    .filter(([, t]) => t >= cutoff)
    .sort((a, b) => a[1] - b[1])
    .slice(-2000);
  writeJson(goneKv, FACT_GONE_KEY, Object.fromEntries(kept));
}

/** Persistent store backed by localStorage (with an in-memory fallback). */
export class PersistentStore implements MemoryStore {
  private kv: KV;

  constructor(kv?: KV) {
    this.kv = kv ?? makeKV();
  }

  // ── Durable facts ──
  async remember(text: string, saJson?: string): Promise<ToolResult> {
    const t = text.trim();
    if (!t) return { ok: false, summary: "Nothing to remember." };
    const facts = readJson<string[]>(this.kv, FACTS_KEY, []);
    if (!facts.includes(t)) {
      facts.push(t);
      const times = readJson<Record<string, number>>(this.kv, FACT_TIMES_KEY, {});
      times[t] = Date.now();
      writeJson(this.kv, FACT_TIMES_KEY, times);
      // The write can genuinely fail (localStorage quota is shared with archived
      // threads and fills up). Reporting ok:true regardless meant JARVIS promised to
      // remember something that was gone on the next read.
      if (!writeJson(this.kv, FACTS_KEY, facts)) {
        return {
          ok: false,
          summary: "I couldn't save that, sir — my on-device storage is full.",
          error: "storage_full",
        };
      }
      markFactGone([factKey(t)], 0); // known again: no longer forgotten

      // Also generate embedding for semantic search if we have Vertex credentials
      if (saJson) {
        await withVectorStore(
          async (m) =>
            m.addVectorRecord(String(Date.now()), t, await m.generateEmbedding(t, saJson)),
          (e) => console.error("Vector embedding failed, but fact was saved:", e),
        );
      }
    }
    return { ok: true, summary: "Got it — I'll remember that." };
  }

  async forget(text: string): Promise<ToolResult> {
    const t = text.trim().toLowerCase();
    if (t === "everything") {
      markFactGone(readJson<string[]>(this.kv, FACTS_KEY, []).map(factKey));
      writeJson(this.kv, FACTS_KEY, []);
      await withVectorStore((m) => m.clearVectors());
      return { ok: true, summary: "Forgotten everything I knew about you." };
    }
    const facts = readJson<string[]>(this.kv, FACTS_KEY, []);
    const kept = facts.filter((f) => !f.toLowerCase().includes(t));
    writeJson(this.kv, FACTS_KEY, kept);
    markFactGone(facts.filter((f) => !kept.includes(f)).map(factKey));

    await withVectorStore((m) => {
      const removed = facts.filter((f) => f.toLowerCase().includes(t));
      for (const factText of removed) m.deleteVectorRecordByText(factText);
    });

    // A no-op deletion is not a success: the model is told tool results are the
    // source of truth, so ok:true here had it report the fact as deleted.
    return kept.length === facts.length
      ? { ok: false, summary: "I don't have anything matching that, sir.", error: "no_match" }
      : { ok: true, summary: "Forgotten." };
  }

  async listFacts(): Promise<Array<{ text: string; ts?: number }>> {
    const times = readJson<Record<string, number>>(this.kv, FACT_TIMES_KEY, {});
    return readJson<string[]>(this.kv, FACTS_KEY, []).map((text) => ({ text, ts: times[text] }));
  }

  async deleteFact(text: string): Promise<ToolResult> {
    const facts = readJson<string[]>(this.kv, FACTS_KEY, []);
    if (!facts.includes(text))
      return { ok: false, summary: "That fact is already gone.", error: "no_match" };
    writeJson(
      this.kv,
      FACTS_KEY,
      facts.filter((f) => f !== text),
    );
    const times = readJson<Record<string, number>>(this.kv, FACT_TIMES_KEY, {});
    delete times[text];
    writeJson(this.kv, FACT_TIMES_KEY, times);
    markFactGone([factKey(text)]);
    await withVectorStore((m) => m.deleteVectorRecordByText(text));
    return { ok: true, summary: "Forgotten." };
  }

  async facts(query?: string, saJson?: string): Promise<string[]> {
    const allFacts = readJson<string[]>(this.kv, FACTS_KEY, []);
    if (!query || allFacts.length < 5) {
      // Fast path: if no query or very few facts, just return all of them
      return allFacts;
    }
    if (!saJson) return keywordRank(query, allFacts);

    const top = await withVectorStore(
      async (m) => m.searchTopK(await m.generateEmbedding(query, saJson), 3),
      (e) => console.error("Semantic search failed, falling back to keyword rank:", e),
    );
    if (top && top.length > 0) return top.map((r) => r.text);

    return keywordRank(query, allFacts);
  }

  // ── Conversation history ──
  activeThreadId(): string {
    const existing = safeGet(this.kv, ACTIVE_THREAD_KEY);
    if (existing && existing.trim()) return existing.trim();
    const created = threadId();
    writeJsonRaw(this.kv, ACTIVE_THREAD_KEY, created);
    return created;
  }

  private readTurns(): ChatMessage[] {
    return sanitizeTurns(readJson<unknown>(this.kv, TURNS_KEY, []));
  }

  private readRecents(): ArchivedThread[] {
    return sanitizeRecents(readJson<unknown>(this.kv, RECENTS_KEY, []));
  }

  async recentTurns(limit = MAX_TURNS): Promise<ChatMessage[]> {
    const turns = this.readTurns();
    return turns.slice(-limit);
  }

  async appendTurn(message: ChatMessage): Promise<void> {
    if (!message || typeof message.content !== "string") return;
    // Ensure the active conversation has a durable id as soon as turns exist.
    this.activeThreadId();
    const turns = this.readTurns();
    turns.push({ ...message, content: clip(message.content) });
    // Keep only the last MAX_TURNS so persisted history stays bounded.
    writeJson(this.kv, TURNS_KEY, turns.slice(-MAX_TURNS));
  }

  async archiveConversation(): Promise<void> {
    const turns = this.readTurns();
    const activeId = safeGet(this.kv, ACTIVE_THREAD_KEY)?.trim() || "";
    if (turns.length) {
      const recents = this.readRecents();
      const nextRecents = upsertArchiveEntry(recents, turns, activeId || threadId());
      // Never wipe the active chat if archiving to localStorage fails (e.g. quota full).
      if (!writeJson(this.kv, RECENTS_KEY, nextRecents)) return;
    }
    if (!writeJson(this.kv, TURNS_KEY, [])) return;
    writeJsonRaw(this.kv, ACTIVE_THREAD_KEY, threadId());
  }

  async clearConversation(): Promise<ToolResult> {
    if (!writeJson(this.kv, TURNS_KEY, [])) {
      return {
        ok: false,
        summary: "I couldn't clear this conversation — on-device storage is unavailable.",
        error: "storage_full",
      };
    }
    writeJsonRaw(this.kv, ACTIVE_THREAD_KEY, threadId());
    return { ok: true, summary: "Conversation cleared." };
  }

  async listRecents(): Promise<ArchivedThread[]> {
    return this.readRecents().slice().reverse();
  }

  async loadRecent(id: string): Promise<ChatMessage[] | null> {
    if (!id || typeof id !== "string") return null;
    const hit = this.readRecents().find((r) => r.id === id);
    return hit ? hit.turns.map((t) => ({ ...t })) : null;
  }

  async deleteRecent(id: string): Promise<void> {
    if (!id || typeof id !== "string") return;
    const recents = this.readRecents();
    const filtered = recents.filter((r) => r.id !== id);
    if (filtered.length === recents.length) return;
    writeJson(this.kv, RECENTS_KEY, filtered);
  }

  async clearRecents(): Promise<void> {
    writeJson(this.kv, RECENTS_KEY, []);
  }

  async restoreRecent(id: string): Promise<boolean> {
    if (!id || typeof id !== "string") return false;
    const recents = this.readRecents();
    const target = recents.find((r) => r.id === id);
    if (!target || target.turns.length === 0) return false;

    const currentTurns = this.readTurns();
    const currentId = safeGet(this.kv, ACTIVE_THREAD_KEY)?.trim() || "";
    const prevTurnsRaw = safeGet(this.kv, TURNS_KEY);
    const prevRecentsRaw = safeGet(this.kv, RECENTS_KEY);
    const prevActiveRaw = safeGet(this.kv, ACTIVE_THREAD_KEY);

    // Pop the thread being restored out of Recents so it never appears in both places.
    const withoutTarget = recents.filter((r) => r.id !== id);
    const outgoingId = currentId && currentId !== id ? currentId : threadId();
    const nextRecents = currentTurns.length
      ? upsertArchiveEntry(withoutTarget, currentTurns, outgoingId)
      : withoutTarget;

    // If the user somehow re-opened the exact active id with turns already matching,
    // just drop the duplicate archived copy cleanly without losing history.
    const turnsToRestore = target.turns.map((t) => ({ ...t }));

    // Commit archive FIRST so a quota failure never destroys the outgoing conversation.
    if (!writeJson(this.kv, RECENTS_KEY, nextRecents)) {
      return false;
    }
    if (!writeJson(this.kv, TURNS_KEY, turnsToRestore)) {
      // Roll back Recents to its exact previous raw value if activating the target fails.
      restoreRaw(this.kv, RECENTS_KEY, prevRecentsRaw);
      return false;
    }
    if (!writeJsonRaw(this.kv, ACTIVE_THREAD_KEY, target.id)) {
      // Keep active thread pointer consistent with active turns; roll back both if needed.
      restoreRaw(this.kv, TURNS_KEY, prevTurnsRaw);
      restoreRaw(this.kv, RECENTS_KEY, prevRecentsRaw);
      restoreRaw(this.kv, ACTIVE_THREAD_KEY, prevActiveRaw);
      return false;
    }
    return true;
  }
}

let threadSeq = 0;

function threadId(): string {
  threadSeq = (threadSeq + 1) % 0xffff;
  const rand = Math.random().toString(36).slice(2, 6);
  return `t_${Date.now().toString(36)}_${threadSeq.toString(36)}${rand}`;
}

function safeGet(kv: KV, key: string): string | null {
  try {
    return kv.get(key);
  } catch {
    return null;
  }
}

function writeJsonRaw(kv: KV, key: string, value: string): boolean {
  try {
    kv.set(key, value);
    return true;
  } catch {
    return false;
  }
}

function restoreRaw(kv: KV, key: string, raw: string | null): void {
  try {
    if (raw === null) kv.remove(key);
    else kv.set(key, raw);
  } catch {
    /* best-effort rollback */
  }
}

const VALID_ROLES = new Set(["system", "user", "assistant", "tool"]);

function sanitizeTurns(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.role !== "string" || !VALID_ROLES.has(m.role)) continue;
    if (typeof m.content !== "string") continue;
    out.push(item as ChatMessage);
  }
  return out.slice(-MAX_TURNS);
}

function sanitizeRecents(raw: unknown): ArchivedThread[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: ArchivedThread[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id.trim()) continue;
    if (seenIds.has(r.id)) continue;
    const turns = sanitizeTurns(r.turns);
    if (!turns.length) continue;
    const title =
      typeof r.title === "string" && r.title.trim()
        ? r.title.slice(0, 60)
        : deriveTitle(turns);
    const savedAt =
      typeof r.savedAt === "number" && Number.isFinite(r.savedAt) && r.savedAt > 0
        ? r.savedAt
        : Date.now();
    seenIds.add(r.id);
    out.push({ id: r.id, title, savedAt, turns });
  }
  return out.slice(-MAX_RECENTS);
}

function deriveTitle(turns: ChatMessage[]): string {
  const firstUser = turns.find((t) => t.role === "user");
  const base = (firstUser?.display ?? firstUser?.content ?? "Conversation").trim();
  return (base || "Conversation").slice(0, 60);
}

function turnsSignature(turns: ChatMessage[]): string {
  return JSON.stringify(
    turns.map((t) => [t.role, t.display ?? "", t.content]),
  );
}

function upsertArchiveEntry(
  recents: ArchivedThread[],
  turns: ChatMessage[],
  candidateId: string,
): ArchivedThread[] {
  const sig = turnsSignature(turns);
  const title = deriveTitle(turns);
  const now = Date.now();
  const byId = recents.findIndex((r) => r.id === candidateId);
  if (byId >= 0) {
    const updated: ArchivedThread = {
      id: candidateId,
      title,
      savedAt: now,
      turns: turns.map((t) => ({ ...t })),
    };
    const rest = recents.filter((_, idx) => idx !== byId);
    return [...rest, updated].slice(-MAX_RECENTS);
  }
  // Prevent duplicate archive entries when the exact same conversation turns were already saved.
  const bySig = recents.findIndex((r) => turnsSignature(r.turns) === sig);
  if (bySig >= 0) {
    const existing = recents[bySig];
    const rest = recents.filter((_, idx) => idx !== bySig);
    return [...rest, { ...existing, savedAt: now }].slice(-MAX_RECENTS);
  }
  return [
    ...recents,
    { id: candidateId, title, savedAt: now, turns: turns.map((t) => ({ ...t })) },
  ].slice(-MAX_RECENTS);
}

/** The default store the brain uses: persistent when storage is available. */
export function createStore(): MemoryStore {
  return new PersistentStore();
}

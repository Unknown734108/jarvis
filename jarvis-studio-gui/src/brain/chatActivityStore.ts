/**
 * chatActivityStore.ts — Bounded, persistent record of genuine tool executions
 * linked to their exact conversationId and assistant messageId.
 *
 * Rules:
 * - Never fabricates results: entries only reflect real tool dispatches.
 * - Supports running | succeeded | failed | cancelled | interrupted.
 * - Hard cap of 640 entries (oldest finished entries evicted first).
 * - On restart (fresh store instance), any entry still marked "running" that isn't
 *   in the live in-process Set is honestly transitioned to "interrupted".
 * - Safe against corrupted JSON and localStorage quota failures.
 */

import { makeKV, type KV } from "./memory/store";

export const CHAT_ACTIVITY_KEY = "astra.chatActivity.v1";
export const MAX_CHAT_ACTIVITY_ENTRIES = 640;

const MAX_TOOL_CHARS = 80;
const MAX_SUMMARY_CHARS = 320;
const MAX_DETAIL_CHARS = 240;
const MAX_ERROR_CHARS = 240;

export type ChatActivityStatus =
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface ChatActivityEntry {
  id: string;
  conversationId: string;
  messageId: string;
  tool: string;
  summary: string;
  detail?: string;
  status: ChatActivityStatus;
  error?: string;
  startedAt: number;
  updatedAt: number;
}

export interface RecordStartInput {
  id?: string;
  conversationId: string;
  messageId: string;
  tool: string;
  detail?: string;
  now?: number;
}

export interface RecordFinishInput {
  id?: string;
  conversationId: string;
  messageId: string;
  tool: string;
  status: Exclude<ChatActivityStatus, "running">;
  summary: string;
  detail?: string;
  error?: string;
  now?: number;
}

const VALID_STATUSES = new Set<ChatActivityStatus>([
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);

const TERMINAL_STATUSES = new Set<ChatActivityStatus>([
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);

const INTERRUPTED_ERROR = "Interrupted before completion (app closed or restarted).";

function clip(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function safeId(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    const clean = value.trim();
    if (/^[a-zA-Z0-9_:.-]{1,160}$/.test(clean)) return clean;
  }
  return fallback;
}

let seq = 0;
function nextActivityId(now: number): string {
  seq = (seq + 1) % 0xfffff;
  return `act_${now.toString(36)}_${seq.toString(36)}`;
}

function sanitizeEntry(raw: unknown): ChatActivityEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const conversationId = typeof r.conversationId === "string" ? r.conversationId.trim() : "";
  const messageId = typeof r.messageId === "string" ? r.messageId.trim() : "";
  const tool = clip(r.tool, MAX_TOOL_CHARS);
  const status = r.status as ChatActivityStatus;
  if (!id || !conversationId || !messageId || !tool) return null;
  if (!VALID_STATUSES.has(status)) return null;
  const startedAt =
    typeof r.startedAt === "number" && Number.isFinite(r.startedAt) && r.startedAt > 0
      ? r.startedAt
      : Date.now();
  const updatedAt =
    typeof r.updatedAt === "number" && Number.isFinite(r.updatedAt) && r.updatedAt > 0
      ? r.updatedAt
      : startedAt;
  const summary = clip(r.summary, MAX_SUMMARY_CHARS);
  const detail = clip(r.detail, MAX_DETAIL_CHARS);
  const error = clip(r.error, MAX_ERROR_CHARS);
  return {
    id,
    conversationId,
    messageId,
    tool,
    summary,
    ...(detail ? { detail } : {}),
    status,
    ...(error ? { error } : {}),
    startedAt,
    updatedAt,
  };
}

function capEntries(entries: ChatActivityEntry[], liveIds: Set<string>): ChatActivityEntry[] {
  if (entries.length <= MAX_CHAT_ACTIVITY_ENTRIES) return entries;
  const result = [...entries];
  // Prefer evicting oldest non-live entries first so active tool traces aren't lost.
  while (result.length > MAX_CHAT_ACTIVITY_ENTRIES) {
    const dropIdx = result.findIndex((e) => !liveIds.has(e.id));
    result.splice(dropIdx >= 0 ? dropIdx : 0, 1);
  }
  return result;
}

export class ChatActivityStore {
  private kv: KV;
  private liveIds = new Set<string>();
  private listeners = new Set<() => void>();
  private cache: ChatActivityEntry[] | null = null;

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
        /* observer must never break storage */
      }
    }
  }

  private read(): ChatActivityEntry[] {
    if (this.cache) return this.cache;
    try {
      const raw = this.kv.get(CHAT_ACTIVITY_KEY);
      if (!raw) {
        this.cache = [];
        return this.cache;
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        this.cache = [];
        return this.cache;
      }
      const seen = new Set<string>();
      const cleaned: ChatActivityEntry[] = [];
      for (const item of parsed) {
        const entry = sanitizeEntry(item);
        if (!entry || seen.has(entry.id)) continue;
        seen.add(entry.id);
        cleaned.push(entry);
      }
      this.cache = capEntries(cleaned, this.liveIds);
      return this.cache;
    } catch {
      this.cache = [];
      return this.cache;
    }
  }

  private write(entries: ChatActivityEntry[]): boolean {
    const capped = capEntries(entries, this.liveIds);
    try {
      this.kv.set(CHAT_ACTIVITY_KEY, JSON.stringify(capped));
      this.cache = capped;
      this.emit();
      return true;
    } catch {
      // Storage quota fallback: trim oldest 25% of non-live entries and retry once.
      const trimmed = [...capped];
      const target = Math.max(0, Math.floor(capped.length * 0.75));
      while (trimmed.length > target) {
        const idx = trimmed.findIndex((e) => !this.liveIds.has(e.id));
        if (idx < 0) break;
        trimmed.splice(idx, 1);
      }
      try {
        this.kv.set(CHAT_ACTIVITY_KEY, JSON.stringify(trimmed));
        this.cache = trimmed;
        this.emit();
        return true;
      } catch {
        this.cache = capped;
        this.emit();
        return false;
      }
    }
  }

  /** Transition any non-live "running" entries left over from a previous session to "interrupted". */
  markInterrupted(now: number = Date.now()): number {
    const current = this.read();
    let changed = 0;
    const next = current.map((e) => {
      if (e.status === "running" && !this.liveIds.has(e.id)) {
        changed++;
        return {
          ...e,
          status: "interrupted" as const,
          error: e.error || INTERRUPTED_ERROR,
          summary: e.summary || `Interrupted: ${e.tool}`,
          updatedAt: now,
        };
      }
      return e;
    });
    if (changed > 0) this.write(next);
    return changed;
  }

  /** Record the start of a genuine tool dispatch. */
  recordStart(input: RecordStartInput): ChatActivityEntry | null {
    const conversationId = safeId(input.conversationId, "");
    const messageId = safeId(input.messageId, "");
    const tool = clip(input.tool, MAX_TOOL_CHARS);
    if (!conversationId || !messageId || !tool) return null;
    const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
    const id = safeId(input.id, nextActivityId(now));
    const detail = clip(input.detail, MAX_DETAIL_CHARS);
    const entry: ChatActivityEntry = {
      id,
      conversationId,
      messageId,
      tool,
      summary: `Running ${tool}…`,
      ...(detail ? { detail } : {}),
      status: "running",
      startedAt: now,
      updatedAt: now,
    };
    this.liveIds.add(id);
    const current = this.read().filter((e) => e.id !== id);
    this.write([...current, entry]);
    return entry;
  }

  /** Finish an existing running entry (by id) or record a completed dispatch directly. */
  recordFinish(input: RecordFinishInput): ChatActivityEntry | null {
    const conversationId = safeId(input.conversationId, "");
    const messageId = safeId(input.messageId, "");
    const tool = clip(input.tool, MAX_TOOL_CHARS);
    if (!conversationId || !messageId || !tool) return null;
    const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
    const status = TERMINAL_STATUSES.has(input.status) ? input.status : "failed";
    const summary = clip(input.summary, MAX_SUMMARY_CHARS);
    const detail = clip(input.detail, MAX_DETAIL_CHARS);
    const error = clip(input.error, MAX_ERROR_CHARS);

    const current = this.read();
    const matchIdx = input.id ? current.findIndex((e) => e.id === input.id) : -1;
    if (matchIdx >= 0) {
      const existing = current[matchIdx];
      this.liveIds.delete(existing.id);
      // Never regress a terminal status back to running (status is already terminal here).
      const updated: ChatActivityEntry = {
        ...existing,
        conversationId: existing.conversationId || conversationId,
        messageId: existing.messageId || messageId,
        tool,
        status,
        summary: summary || existing.summary,
        ...(detail ? { detail } : {}),
        ...(error ? { error } : existing.error ? { error: existing.error } : {}),
        updatedAt: now,
      };
      const next = [...current];
      next[matchIdx] = updated;
      this.write(next);
      return updated;
    }

    const id = safeId(input.id, nextActivityId(now));
    this.liveIds.delete(id);
    const entry: ChatActivityEntry = {
      id,
      conversationId,
      messageId,
      tool,
      summary,
      ...(detail ? { detail } : {}),
      status,
      ...(error ? { error } : {}),
      startedAt: now,
      updatedAt: now,
    };
    this.write([...current, entry]);
    return entry;
  }

  /** Mark any still-running entries for a turn/conversation as cancelled or interrupted. */
  finalizePending(
    conversationId: string,
    status: "cancelled" | "interrupted",
    reason?: string,
    now: number = Date.now(),
  ): number {
    const current = this.read();
    let changed = 0;
    const errText =
      clip(reason, MAX_ERROR_CHARS) ||
      (status === "cancelled" ? "Stopped before completion." : INTERRUPTED_ERROR);
    const next = current.map((e) => {
      if (e.conversationId === conversationId && e.status === "running") {
        this.liveIds.delete(e.id);
        changed++;
        return {
          ...e,
          status,
          error: errText,
          summary: status === "cancelled" ? `Cancelled: ${e.tool}` : `Interrupted: ${e.tool}`,
          updatedAt: now,
        };
      }
      return e;
    });
    if (changed > 0) this.write(next);
    return changed;
  }

  listAll(): ChatActivityEntry[] {
    return [...this.read()];
  }

  listForConversation(conversationId: string): ChatActivityEntry[] {
    if (!conversationId) return [];
    return this.read().filter((e) => e.conversationId === conversationId);
  }

  listForMessage(conversationId: string, messageId: string): ChatActivityEntry[] {
    if (!conversationId || !messageId) return [];
    return this.read().filter(
      (e) => e.conversationId === conversationId && e.messageId === messageId,
    );
  }

  /** Count of persisted activity entries per conversationId (for history badges). */
  countsByConversation(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const e of this.read()) {
      counts[e.conversationId] = (counts[e.conversationId] ?? 0) + 1;
    }
    return counts;
  }

  deleteForConversation(conversationId: string): void {
    if (!conversationId) return;
    const current = this.read();
    const kept = current.filter((e) => {
      if (e.conversationId === conversationId) {
        this.liveIds.delete(e.id);
        return false;
      }
      return true;
    });
    if (kept.length !== current.length) this.write(kept);
  }

  /** Remove entries belonging to any conversation NOT in `keepIds`. */
  keepOnlyConversations(keepIds: Iterable<string>): void {
    const keep = new Set(keepIds);
    const current = this.read();
    const kept = current.filter((e) => {
      if (keep.has(e.conversationId) || this.liveIds.has(e.id)) return true;
      return false;
    });
    if (kept.length !== current.length) this.write(kept);
  }

  clearAll(): void {
    this.liveIds.clear();
    this.write([]);
  }
}

export const sharedChatActivityStore = new ChatActivityStore();

/** Derive a concise, safe human-readable label for what a tool spec requested. */
export function describeActionSpec(spec: { type?: string; [k: string]: unknown } | null | undefined): string {
  if (!spec || typeof spec !== "object") return "";
  const candidate =
    (typeof spec.goal === "string" && spec.goal) ||
    (typeof spec.query === "string" && spec.query) ||
    (typeof spec.title === "string" && spec.title) ||
    (typeof spec.text === "string" && spec.text) ||
    (typeof spec.app === "string" && spec.app) ||
    (typeof spec.name === "string" && spec.name) ||
    (typeof spec.action === "string" && spec.action) ||
    (typeof spec.prompt === "string" && spec.prompt) ||
    "";
  return clip(candidate, MAX_DETAIL_CHARS);
}

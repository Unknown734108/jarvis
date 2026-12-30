/**
 * ASTRA User-Controlled Backup, Export & Restore (Data Portability).
 *
 * Strictly excludes ALL secrets and biometric data:
 *   - API keys (gemini, groq, openrouter, mistral, nvidia, tavily, elevenlabs, maps)
 *   - Vertex Service Account JSON / OAuth tokens
 *   - Voice identity embeddings / biometric templates
 *
 * Zero automatic cloud upload — export produces a local JSON string only.
 * Restore validates schema version, integrity, and rejects corrupted payloads
 * without overwriting existing data.
 */

import { makeKV, type KV } from "./memory/store";

export const BACKUP_SCHEMA = "astra.backup.v1";

/** Exact localStorage keys allowed in a portable non-secret backup. */
export const EXPORTABLE_PREFIXES = [
  "jarvis.memory.",
  "jarvis.android.facts",
  "jarvis.android.routines",
  "jarvis.astra.memory.",
  "jarvis.astra.structured",
  "jarvis.astra.chat_activity",
  "jarvis.astra.audit",
  "jarvis.astra.missions",
  "jarvis.astra.event_log",
  "jarvis.astra.proactive",
  "jarvis.schedule.",
  "jarvis.routines",
  "jarvis.skills",
  "jarvis.personality",
  "astra.",
];

const FORBIDDEN_KEY_RE =
  /(?:api[_-]?key|secret|token|password|credential|service[_-]?account|vertex_sa|keystore|biometric|voice_template|embedding)/i;

const FORBIDDEN_VALUE_RE =
  /\b(?:AIza[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z_-]{20,}|ya29\.[0-9A-Za-z._-]{20,}|"private_key"\s*:)\b/;

export interface AstraBackup {
  schema: typeof BACKUP_SCHEMA;
  exportedAt: string;
  appVersion: string;
  entryCount: number;
  checksum: string;
  excludedKeys: string[];
  data: Record<string, string>;
}

export interface BackupValidation {
  ok: boolean;
  error?: string;
  entryCount: number;
  exportedAt?: string;
  skippedUnsafeKeys: string[];
}

export interface RestoreResult {
  ok: boolean;
  error?: string;
  restoredCount: number;
  skippedUnsafeKeys: string[];
}

/** Deterministic FNV-1a 32-bit hex digest for corruption detection (not cryptographic auth). */
export function computeBackupChecksum(data: Record<string, string>): string {
  const canonical = JSON.stringify(
    Object.keys(data)
      .sort()
      .map((k) => [k, data[k]]),
  );
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function isExportableKey(key: string): boolean {
  if (FORBIDDEN_KEY_RE.test(key)) return false;
  return EXPORTABLE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function collectStorageKeys(kv: KV): string[] {
  if (typeof localStorage !== "undefined" && kv === makeKV()) {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    return keys;
  }
  const maybeKeys = (kv as { keys?: () => string[] }).keys;
  return typeof maybeKeys === "function" ? maybeKeys.call(kv) : [];
}

/** Build a portable JSON backup object containing only non-secret user data. */
export function createBackup(
  kv?: KV,
  explicitKeys?: string[],
  appVersion = "phase3",
): AstraBackup {
  const store = kv ?? makeKV();
  const candidates = explicitKeys ?? collectStorageKeys(store);
  const data: Record<string, string> = {};
  const excludedKeys: string[] = [];

  for (const key of candidates.sort()) {
    if (!isExportableKey(key)) {
      if (FORBIDDEN_KEY_RE.test(key)) excludedKeys.push(key);
      continue;
    }
    const raw = store.get(key);
    if (raw === null || raw === undefined) continue;
    if (FORBIDDEN_VALUE_RE.test(raw)) {
      excludedKeys.push(key);
      continue;
    }
    data[key] = raw;
  }

  return {
    schema: BACKUP_SCHEMA,
    exportedAt: new Date().toISOString(),
    appVersion,
    entryCount: Object.keys(data).length,
    checksum: computeBackupChecksum(data),
    excludedKeys,
    data,
  };
}

export function exportBackupJson(kv?: KV, explicitKeys?: string[], appVersion = "phase3"): string {
  return JSON.stringify(createBackup(kv, explicitKeys, appVersion), null, 2);
}

/** Validate a backup JSON string without modifying storage. */
export function validateBackupJson(jsonText: string): BackupValidation {
  if (!jsonText || typeof jsonText !== "string") {
    return { ok: false, error: "Backup file is empty.", entryCount: 0, skippedUnsafeKeys: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: "Backup file is not valid JSON.", entryCount: 0, skippedUnsafeKeys: [] };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Backup payload must be a JSON object.", entryCount: 0, skippedUnsafeKeys: [] };
  }
  const obj = parsed as Partial<AstraBackup>;
  if (obj.schema !== BACKUP_SCHEMA) {
    return {
      ok: false,
      error: `Unsupported backup schema: ${String(obj.schema ?? "missing")}. Expected ${BACKUP_SCHEMA}.`,
      entryCount: 0,
      skippedUnsafeKeys: [],
    };
  }
  if (!obj.data || typeof obj.data !== "object" || Array.isArray(obj.data)) {
    return { ok: false, error: "Backup data map is missing or corrupted.", entryCount: 0, skippedUnsafeKeys: [] };
  }

  const data = obj.data as Record<string, unknown>;
  const strMap: Record<string, string> = {};
  const skippedUnsafeKeys: string[] = [];

  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== "string") {
      return { ok: false, error: `Corrupted entry for key "${k}".`, entryCount: 0, skippedUnsafeKeys: [] };
    }
    strMap[k] = v;
    if (!isExportableKey(k) || FORBIDDEN_VALUE_RE.test(v)) {
      skippedUnsafeKeys.push(k);
    }
  }

  const expected = computeBackupChecksum(strMap);
  if (obj.checksum !== expected) {
    return {
      ok: false,
      error: "Backup checksum mismatch — file may be modified or corrupted.",
      entryCount: 0,
      skippedUnsafeKeys,
    };
  }

  return {
    ok: true,
    entryCount: Object.keys(strMap).length - skippedUnsafeKeys.length,
    exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : undefined,
    skippedUnsafeKeys,
  };
}

const TOMBSTONE_KEYS = [
  "jarvis.android.facts.gone.v1",
  "jarvis.android.routines.gone.v1",
] as const;

function normFactKey(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);
}

function mergeTombstoneMaps(existingRaw: string | null, incomingRaw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of [existingRaw, incomingRaw]) {
    if (!raw) continue;
    try {
      const obj = JSON.parse(raw) as unknown;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
          const ts = Number(v);
          if (k && Number.isFinite(ts) && ts > 0) {
            out[k] = Math.max(out[k] ?? 0, ts);
          }
        }
      }
    } catch {
      /* ignore corrupt existing map */
    }
  }
  return out;
}

/**
 * Restore a validated backup into `kv`. Refuses corrupted or mismatched payloads
 * before making any write. Never restores API keys or secret-bearing entries.
 * Merges tombstones (union, keeping newest delete timestamp) so deleted memories
 * or routines can never resurrect from an older backup.
 */
export function restoreBackupJson(jsonText: string, kv?: KV): RestoreResult {
  const check = validateBackupJson(jsonText);
  if (!check.ok) {
    return {
      ok: false,
      error: check.error,
      restoredCount: 0,
      skippedUnsafeKeys: check.skippedUnsafeKeys,
    };
  }
  const store = kv ?? makeKV();
  const parsed = JSON.parse(jsonText) as AstraBackup;

  // 1. Merge tombstones first so subsequent fact/routine restores honor deletions.
  const mergedFactGone = mergeTombstoneMaps(
    store.get("jarvis.android.facts.gone.v1"),
    parsed.data["jarvis.android.facts.gone.v1"] ?? "",
  );
  const mergedRoutineGone = mergeTombstoneMaps(
    store.get("jarvis.android.routines.gone.v1"),
    parsed.data["jarvis.android.routines.gone.v1"] ?? "",
  );

  let restoredCount = 0;
  for (const [k, v] of Object.entries(parsed.data)) {
    if (!isExportableKey(k) || FORBIDDEN_VALUE_RE.test(v)) continue;
    if ((TOMBSTONE_KEYS as readonly string[]).includes(k)) continue;

    if (k === "jarvis.android.facts.v1" || k === "jarvis.memory.facts") {
      try {
        const arr = JSON.parse(v) as unknown;
        if (Array.isArray(arr)) {
          const filtered = arr.filter((item) => {
            const key = typeof item === "string" ? normFactKey(item) : "";
            return key && !(key in mergedFactGone);
          });
          store.set(k, JSON.stringify(filtered));
          restoredCount += 1;
          continue;
        }
      } catch {
        /* fall through */
      }
    }

    if (k === "jarvis.android.routines.v1") {
      try {
        const arr = JSON.parse(v) as unknown;
        if (Array.isArray(arr)) {
          const filtered = arr.filter((item) => {
            const name =
              item && typeof item === "object" && "name" in item
                ? String((item as { name?: unknown }).name ?? "")
                : "";
            return name && !(normFactKey(name) in mergedRoutineGone);
          });
          store.set(k, JSON.stringify(filtered));
          restoredCount += 1;
          continue;
        }
      } catch {
        /* fall through */
      }
    }

    store.set(k, v);
    restoredCount += 1;
  }

  if (Object.keys(mergedFactGone).length > 0) {
    store.set("jarvis.android.facts.gone.v1", JSON.stringify(mergedFactGone));
    if ("jarvis.android.facts.gone.v1" in parsed.data) restoredCount += 1;
  }
  if (Object.keys(mergedRoutineGone).length > 0) {
    store.set("jarvis.android.routines.gone.v1", JSON.stringify(mergedRoutineGone));
    if ("jarvis.android.routines.gone.v1" in parsed.data) restoredCount += 1;
  }

  return {
    ok: true,
    restoredCount,
    skippedUnsafeKeys: check.skippedUnsafeKeys,
  };
}

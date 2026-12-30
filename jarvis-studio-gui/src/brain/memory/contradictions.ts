/**
 * contradictions.ts — Pure duplicate, refinement, and contradiction detection
 * for ASTRA's structured long-term memory.
 *
 * Conservative by design:
 * - Never guesses that unrelated items are duplicates.
 * - Flags clear polarity flips (likes vs dislikes, always vs never, vegetarian vs eats meat)
 *   and conflicting same-key factual statements rather than silently overwriting established memory.
 */

export type MemoryProvenance = "confirmed" | "instruction" | "inferred" | "unverified";

export type MemoryRelation = "exact" | "duplicate" | "contradiction" | "refinement" | "distinct";

const PROVENANCE_RANK: Record<MemoryProvenance, number> = {
  instruction: 4,
  confirmed: 3,
  inferred: 2,
  unverified: 1,
};

export function provenanceRank(p: MemoryProvenance): number {
  return PROVENANCE_RANK[p] ?? 1;
}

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
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "and",
  "or",
  "that",
  "this",
  "it",
  "as",
  "by",
  "about",
]);

const VOICE_PREFIX = /^(?:my|the\s+user['’]?s|user['’]?s|user|i\s+am|i['’]?m|i)\s+/i;

const NEGATION_RE = /\b(?:no|not|never|don['’]?t|doesn['’]?t|won['’]?t|can['’]?t|hate|hates|dislike|dislikes|avoid|avoids|stop|stopped|quit|allergic)\b/i;

const POSITIVE_PREF_RE = /\b(?:like|likes|love|loves|prefer|prefers|enjoy|enjoys|favorite|favourite|always|use|uses)\b/i;

const ANTONYM_PAIRS: Array<[RegExp, RegExp]> = [
  [/\bvegetarian\b/i, /\b(?:eats?\s+meat|non[- ]?veg(?:etarian)?|carnivore)\b/i],
  [/\bvegan\b/i, /\b(?:eats?\s+(?:dairy|cheese|meat|eggs?)|non[- ]?vegan)\b/i],
  [/\b(?:morning\s+person|early\s+bird)\b/i, /\bnight\s+owl\b/i],
  [/\bdark\s+mode\b/i, /\blight\s+mode\b/i],
  [/\benable[sd]?\b/i, /\bdisable[sd]?\b/i],
];

/** Canonical comparison string removing leading pronouns, punctuation, and extra spaces. */
export function normalizeCoreText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(VOICE_PREFIX, "")
    .replace(/[“”"'.,!?;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function coreTokens(input: string): string[] {
  return (normalizeCoreText(input).match(/[a-z0-9]+/g) ?? []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
}

/** Jaccard token similarity in [0, 1]. */
export function tokenSimilarity(a: string, b: string): number {
  const sa = new Set(coreTokens(a));
  const sb = new Set(coreTokens(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let common = 0;
  for (const t of sa) {
    if (sb.has(t)) common++;
  }
  const union = sa.size + sb.size - common;
  return union === 0 ? 0 : common / union;
}

/** True when two statements clearly oppose each other in polarity or antonym pairs. */
export function isPolarityConflict(existing: string, incoming: string): boolean {
  const a = existing.trim();
  const b = incoming.trim();
  if (!a || !b) return false;

  for (const [rxA, rxB] of ANTONYM_PAIRS) {
    if ((rxA.test(a) && rxB.test(b)) || (rxB.test(a) && rxA.test(b))) {
      return true;
    }
  }

  const negA = NEGATION_RE.test(a);
  const negB = NEGATION_RE.test(b);
  if (negA !== negB) {
    // Only call it a polarity flip when they talk about overlapping subject tokens.
    const sim = tokenSimilarity(
      a.replace(NEGATION_RE, " "),
      b.replace(NEGATION_RE, " "),
    );
    if (sim >= 0.4) return true;
  }

  if (
    (POSITIVE_PREF_RE.test(a) && NEGATION_RE.test(b)) ||
    (POSITIVE_PREF_RE.test(b) && NEGATION_RE.test(a))
  ) {
    const sim = tokenSimilarity(
      a.replace(POSITIVE_PREF_RE, " ").replace(NEGATION_RE, " "),
      b.replace(POSITIVE_PREF_RE, " ").replace(NEGATION_RE, " "),
    );
    if (sim >= 0.45) return true;
  }

  return false;
}

/**
 * Classify how `incoming` relates to `existing`:
 * - `sameKey` means both share the same category + contextKey.
 */
export function classifyMemoryRelation(
  existing: string,
  incoming: string,
  sameKey: boolean,
): MemoryRelation {
  const na = normalizeCoreText(existing);
  const nb = normalizeCoreText(incoming);
  if (!na || !nb) return "distinct";
  if (na === nb) return "exact";
  if (isPolarityConflict(existing, incoming)) return "contradiction";

  const sim = tokenSimilarity(existing, incoming);
  if (sim >= 0.78) return "duplicate";

  if (sameKey) {
    // Very different factual claims under the same key -> flag contradiction for user check
    // if similarity is low enough to look like a replacement rather than a tiny wording tweak.
    return sim < 0.35 ? "contradiction" : "refinement";
  }

  return "distinct";
}

/** Decide whether an incoming upsert may directly overwrite an existing record's content. */
export function canAutoOverwrite(
  existingProvenance: MemoryProvenance,
  incomingProvenance: MemoryProvenance,
  relation: MemoryRelation,
): boolean {
  if (relation === "exact" || relation === "duplicate") return false;
  if (relation === "contradiction") return false;
  // Never let inferred/unverified claims overwrite confirmed facts or user instructions.
  return provenanceRank(incomingProvenance) >= provenanceRank(existingProvenance);
}

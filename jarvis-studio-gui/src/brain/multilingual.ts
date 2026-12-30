/**
 * ASTRA Multilingual Support — English, Hindi (Devanagari), and Hinglish.
 *
 * Provides lightweight, zero-dependency language detection, STT language-hint
 * selection, TTS locale selection, response-language directives, and romanized
 * Hindi/Hinglish command normalization for the local zero-LLM router.
 */

export type LanguageMode = "auto" | "en" | "hi" | "hinglish";
export type DetectedLanguage = "en" | "hi" | "hinglish";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

// Distinctive romanized Hindi tokens (avoid English collisions like "to", "me", "in", "he", "is").
const HINGLISH_TOKENS = new Set([
  "kya",
  "hai",
  "hain",
  "karo",
  "kar",
  "kardo",
  "kholo",
  "khol",
  "band",
  "chalu",
  "jalao",
  "bujhao",
  "bajao",
  "roko",
  "ruk",
  "ruko",
  "jao",
  "aao",
  "batao",
  "bata",
  "bhejo",
  "sunao",
  "kam",
  "zyada",
  "jyada",
  "badhao",
  "ghatao",
  "aaj",
  "kal",
  "samay",
  "waqt",
  "tareekh",
  "kitna",
  "kitne",
  "kitni",
  "kaise",
  "kaisa",
  "kaisi",
  "kahan",
  "kaun",
  "kyun",
  "nahi",
  "nahin",
  "haan",
  "theek",
  "accha",
  "achha",
  "bhai",
  "yaar",
  "mera",
  "meri",
  "mere",
  "apna",
  "apni",
  "tum",
  "aap",
  "main",
  "aur",
  "ya",
  "wala",
  "wali",
  "lagao",
  "hatao",
  "chup",
  "awaaz",
  "awaz",
  "roshni",
]);

/** Detect whether user text is English, Devanagari Hindi, or romanized Hinglish. */
export function detectLanguage(text: string): DetectedLanguage {
  const clean = (text ?? "").trim();
  if (!clean) return "en";
  if (DEVANAGARI_RE.test(clean)) return "hi";

  const words = clean
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "en";

  let hits = 0;
  for (const w of words) {
    if (HINGLISH_TOKENS.has(w)) hits += 1;
  }
  if (hits >= 2) return "hinglish";
  if (hits === 1 && words.length <= 4) return "hinglish";
  return "en";
}

/**
 * Whisper STT `language` parameter:
 * - `"en"` for pinned English
 * - `"hi"` for pinned Hindi
 * - `undefined` (auto-detect) for `"auto"` and `"hinglish"` so mixed utterances aren't forced wrong
 */
export function sttLanguageHint(mode: LanguageMode = "auto"): string | undefined {
  if (mode === "en") return "en";
  if (mode === "hi") return "hi";
  return undefined;
}

/** Best BCP-47 TTS locale for on-device speech synthesis. */
export function ttsLocaleFor(mode: LanguageMode, replyText = ""): string {
  if (mode === "hi") return "hi-IN";
  if (mode === "hinglish") return "en-IN";
  if (mode === "en") return "en-IN";
  const detected = detectLanguage(replyText);
  if (detected === "hi") return "hi-IN";
  return "en-IN";
}

/** Short system-prompt instruction for response language matching. */
export function languageDirective(mode: LanguageMode = "auto", lastUserText = ""): string {
  if (mode === "en") return "Reply in clear English.";
  if (mode === "hi") return "Reply in natural Hindi (Devanagari script).";
  if (mode === "hinglish") {
    return "Reply in natural Hinglish (Hindi written in Roman script mixed with concise English).";
  }
  const detected = detectLanguage(lastUserText);
  if (detected === "hi") return "Match the user's language and reply in natural Hindi (Devanagari).";
  if (detected === "hinglish") {
    return "Match the user's language and reply in natural Hinglish (Roman script).";
  }
  return "Match the user's language (English, Hindi, or Hinglish).";
}

/**
 * Normalize common Hindi / Hinglish zero-LLM commands into canonical English
 * phrases that `localRouter.ts` already understands. Returns `null` if no rule matches.
 */
export function normalizeLocalMultilingualCommand(raw: string): string | null {
  const lower = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.!?।]+$/g, "")
    .replace(/\s+/g, " ");
  if (!lower) return null;

  // Emergency stop (Hinglish & Devanagari)
  if (/^(?:ruk\s*jao|ruko|bas\s*karo|chup(?:\s+ho\s*jao)?|band\s*karo|रुक\s*जाओ|रुको|बस\s*करो|चुप)$/.test(lower)) {
    return "stop";
  }
  // Time & date
  if (/(?:time|samay|waqt)\s+(?:kya\s+hai|kitna\s+hua|batao)|(?:कितने\s*बजे|समय\s*क्या\s*है)/.test(lower)) {
    return "what is the time";
  }
  if (/(?:aaj\s+(?:ki\s+)?(?:date|tareekh|tarikh)|aaj\s+kaun\s*sa\s+din)|(?:आज\s*की\s*तारीख)/.test(lower)) {
    return "what is today's date";
  }
  // Flashlight / torch
  if (/(?:flashlight|torch|roshni)\s+(?:on\s+karo|chalu\s+karo|jalao|on\s+kardo)/.test(lower)) {
    return "turn on flashlight";
  }
  if (/(?:flashlight|torch|roshni)\s+(?:off\s+karo|band\s+karo|bujhao|off\s+kardo)/.test(lower)) {
    return "turn off flashlight";
  }
  // Volume
  if (/(?:volume|awaaz|awaz)\s+(?:badhao|zyada\s+karo|jyada\s+karo|tez\s+karo|up\s+karo)/.test(lower)) {
    return "volume up";
  }
  if (/(?:volume|awaaz|awaz)\s+(?:kam\s+karo|ghatao|dheere\s+karo|down\s+karo)/.test(lower)) {
    return "volume down";
  }
  if (/(?:awaaz|awaz|volume)\s+(?:band\s+karo|mute\s+karo)/.test(lower)) {
    return "mute";
  }
  // Silent / DND
  if (/(?:phone\s+)?silent\s+(?:karo|kardo|pe\s+daalo|mode\s+lagao)/.test(lower)) {
    return "silent mode";
  }
  if (/(?:dnd|do\s+not\s+disturb)\s+(?:on\s+karo|chalu\s+karo|lagao)/.test(lower)) {
    return "turn on dnd";
  }
  if (/(?:dnd|do\s+not\s+disturb)\s+(?:off\s+karo|band\s+karo|hatao)/.test(lower)) {
    return "turn off dnd";
  }
  // Media controls
  if (/(?:gaana|music|song)\s+(?:roko|pause\s+karo|band\s+karo)/.test(lower)) {
    return "pause music";
  }
  if (/(?:gaana|music|song)\s+(?:chalao|bajao|play\s+karo|resume\s+karo)/.test(lower)) {
    return "play music";
  }
  if (/(?:agla|next)\s+(?:gaana|song|track)(?:\s+lagao)?/.test(lower)) {
    return "next song";
  }
  if (/(?:pichla|previous)\s+(?:gaana|song|track)(?:\s+lagao)?/.test(lower)) {
    return "previous song";
  }
  // Open app: "<App> kholo" / "<App> open karo"
  const openMatch = lower.match(/^([a-z0-9][a-z0-9 .+-]{1,28})\s+(?:kholo|khol\s+do|open\s+karo|open\s+kardo)$/);
  if (openMatch) {
    return `open ${openMatch[1].trim()}`;
  }
  return null;
}

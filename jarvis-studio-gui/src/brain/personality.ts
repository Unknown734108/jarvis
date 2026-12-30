/**
 * ASTRA Identity & Personality Engine.
 *
 * Provides a consistent, configurable persona without ever letting humour or
 * style compromise task accuracy or truthfulness about tool execution.
 */

import { languageDirective, type LanguageMode } from "./multilingual";

export type PersonalityMode = "witty" | "professional" | "concise" | "companion";
export type AssistantIdentity = "ASTRA" | "JARVIS";

export interface PersonalityConfig {
  identity: AssistantIdentity;
  mode: PersonalityMode;
  honorific?: string;
  /** Controlled wit/sarcasm intensity 0..100 (clamped to 0 in professional/urgent contexts). */
  sarcasmLevel?: number;
  /** Suppress humour automatically during urgent, error, or safety-critical turns. */
  urgencyAware?: boolean;
  /** Optional language directive forwarded from Voice / Privacy settings. */
  languageMode?: LanguageMode;
}

export const DEFAULT_PERSONALITY: PersonalityConfig = {
  identity: "ASTRA",
  mode: "witty",
  sarcasmLevel: 25,
  urgencyAware: true,
};

const MODE_DIRECTIVES: Record<PersonalityMode, string> = {
  witty:
    "Tone: sharp, calm, capable, and subtly witty — light dry humour is welcome only when it does not slow down or obscure an answer.",
  professional:
    "Tone: composed, precise, respectful, and crisp. Avoid jokes and colloquialisms.",
  concise:
    "Tone: ultra-brief and voice-first. Lead with the outcome in one short sentence whenever possible.",
  companion:
    "Tone: warm, supportive, attentive, and natural for ongoing conversation while staying practical and grounded.",
};

/** Build a short anti-repetition note from the last few assistant reply openings. */
export function buildAntiRepetitionNote(recentOpeners: string[]): string {
  const unique = Array.from(
    new Set(
      recentOpeners
        .map((s) => (s ?? "").trim().split(/\s+/).slice(0, 4).join(" "))
        .filter((s) => s.length >= 4),
    ),
  ).slice(0, 4);
  if (unique.length === 0) return "";
  return `Vary your phrasing — avoid reusing these recent openings: ${unique.map((u) => `"${u}"`).join(", ")}.`;
}

/** Compute effective sarcasm intensity 0..100 respecting mode and urgency overrides. */
export function effectiveSarcasmLevel(
  cfg: Partial<PersonalityConfig> = {},
  urgent = false,
): number {
  if (cfg.mode === "professional") return 0;
  if (urgent && cfg.urgencyAware !== false) return 0;
  const raw = typeof cfg.sarcasmLevel === "number" && Number.isFinite(cfg.sarcasmLevel)
    ? cfg.sarcasmLevel
    : cfg.mode === "witty"
      ? 25
      : 0;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

/** Build the identity + tone block injected into system prompts. */
export function buildPersonalityPrompt(
  cfg: Partial<PersonalityConfig> = {},
  opts?: { urgent?: boolean; lastUserText?: string; recentOpeners?: string[] },
): string {
  const identity: AssistantIdentity = cfg.identity === "JARVIS" ? "JARVIS" : "ASTRA";
  const mode: PersonalityMode =
    cfg.mode && cfg.mode in MODE_DIRECTIVES ? cfg.mode : DEFAULT_PERSONALITY.mode;
  const sarcasm = effectiveSarcasmLevel(cfg, opts?.urgent);
  const address = cfg.honorific?.trim()
    ? `Address the user as "${cfg.honorific.trim()}" sparingly when natural.`
    : "";
  const sarcasmNote =
    opts?.urgent && cfg.urgencyAware !== false
      ? "URGENCY OVERRIDE: Respond directly and seriously with zero humour."
      : sarcasm >= 60
        ? `Wit level ${sarcasm}/100: noticeably playful dry sarcasm is allowed on casual chat only, never on errors or safety steps.`
        : sarcasm >= 20
          ? `Wit level ${sarcasm}/100: occasional subtle wit is welcome when appropriate.`
          : "";
  const langNote = cfg.languageMode ? languageDirective(cfg.languageMode, opts?.lastUserText) : "";
  const antiRepeat = opts?.recentOpeners?.length
    ? buildAntiRepetitionNote(opts.recentOpeners)
    : "";
  return [
    `IDENTITY: You are ${identity}, a unified, voice-first autonomous personal AI operating system on the user's Android device.`,
    MODE_DIRECTIVES[mode],
    sarcasmNote,
    langNote,
    address,
    antiRepeat,
    "ACCURACY OVER STYLE: Never fabricate tool outcomes, invent facts, or let personality interfere with exactness. When an action fails or requires permission, state it plainly.",
  ]
    .filter(Boolean)
    .join("\n");
}

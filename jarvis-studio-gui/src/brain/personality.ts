/**
 * ASTRA Identity & Personality Engine.
 *
 * Provides a consistent, configurable persona without ever letting humour or
 * style compromise task accuracy or truthfulness about tool execution.
 */

export type PersonalityMode = "witty" | "professional" | "concise" | "companion";
export type AssistantIdentity = "ASTRA" | "JARVIS";

export interface PersonalityConfig {
  identity: AssistantIdentity;
  mode: PersonalityMode;
  honorific?: string;
}

export const DEFAULT_PERSONALITY: PersonalityConfig = {
  identity: "ASTRA",
  mode: "witty",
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

/** Build the identity + tone block injected into system prompts. */
export function buildPersonalityPrompt(cfg: Partial<PersonalityConfig> = {}): string {
  const identity: AssistantIdentity = cfg.identity === "JARVIS" ? "JARVIS" : "ASTRA";
  const mode: PersonalityMode =
    cfg.mode && cfg.mode in MODE_DIRECTIVES ? cfg.mode : DEFAULT_PERSONALITY.mode;
  const address = cfg.honorific?.trim()
    ? `Address the user as "${cfg.honorific.trim()}" sparingly when natural.`
    : "";
  return [
    `IDENTITY: You are ${identity}, a unified, voice-first autonomous personal AI operating system on the user's Android device.`,
    MODE_DIRECTIVES[mode],
    address,
    "ACCURACY OVER STYLE: Never fabricate tool outcomes, invent facts, or let personality interfere with exactness. When an action fails or requires permission, state it plainly.",
  ]
    .filter(Boolean)
    .join("\n");
}

/* blipState.ts — Pure 11-state priority resolver & conservative contextual
 * emotion detector for the ASTRA Blip companion.
 *
 * Priority (highest → lowest):
 *   1. attention (urgent unread / reminder / permission / incoming call)
 *   2. listening (never overridden by emotions or sleeping)
 *   3. processing / working (never overridden by emotions or sleeping)
 *   4. speaking (never interrupted visually by sleeping or emotions)
 *   5. thinking (active reasoning)
 *   6. tapped (transient user tap feedback)
 *   7. emotion: angry | laughing | crying (contextual, auto-clears)
 *   8. sleeping (genuine idle standby only)
 *   9. idle
 */

export const BLIP_OPERATIONAL_STATES = [
  "idle",
  "listening",
  "thinking",
  "processing",
  "speaking",
  "attention",
  "tapped",
  "sleeping",
] as const;

export const BLIP_EMOTION_STATES = ["angry", "laughing", "crying"] as const;

export const BLIP_ALL_STATES = [
  ...BLIP_OPERATIONAL_STATES,
  ...BLIP_EMOTION_STATES,
] as const;

export type BlipEmotion = (typeof BLIP_EMOTION_STATES)[number];
export type BlipState = (typeof BLIP_ALL_STATES)[number];

export interface ResolveBlipStateInput {
  status?: string | null;
  attention?: boolean;
  tapped?: boolean;
  emotion?: BlipEmotion | string | null;
  sleeping?: boolean;
}

const EMOTION_SET = new Set<string>(BLIP_EMOTION_STATES);

export function isBlipEmotion(value: unknown): value is BlipEmotion {
  return typeof value === "string" && EMOTION_SET.has(value);
}

export function resolveBlipState(input: ResolveBlipStateInput = {}): BlipState {
  const raw = (input.status || "idle").toLowerCase();

  // 1. Attention overrides ordinary states & emotions when urgent interaction is needed
  //    except while the user is actively listening/speaking/processing? Per spec:
  //    "Attention must override ordinary emotional reactions when urgent interaction is required."
  //    "Listening must never be replaced by Laughing. Processing must never be replaced by Crying.
  //     Speaking must never be interrupted visually by Sleeping."
  if (input.attention || raw === "attention") {
    return "attention";
  }

  // 2–5. Active operational states strictly outrank tapped, emotions, and sleeping
  if (raw === "listening") return "listening";
  if (raw === "processing" || raw === "working") return "processing";
  if (raw === "speaking") return "speaking";
  if (raw === "thinking") return "thinking";

  // 6. Direct user tap feedback
  if (input.tapped || raw === "tapped") return "tapped";

  // 7. Contextual emotional expression (prop or explicit status)
  if (isBlipEmotion(input.emotion)) return input.emotion;
  if (isBlipEmotion(raw)) return raw;

  // 8. Genuine idle standby only
  if (input.sleeping || raw === "sleeping") return "sleeping";

  // 9. Default resting state
  return "idle";
}

/**
 * Conservatively detect a Blip emotional reaction from ASTRA's completed reply text.
 * Ignores quoted snippets, negations, dictionary mentions, and ordinary technical errors
 * so angry / laughing / crying only appear on unmistakable conversational moments.
 */
export function detectBlipEmotion(text: string | null | undefined): BlipEmotion | null {
  const raw = (text || "").trim();
  if (!raw) return null;

  // Strip quoted examples ("haha", 'unauthorized', etc.) so explaining words never triggers emotion.
  const s = raw
    .replace(/["“”][^"“”]{0,120}["“”]/g, " ")
    .replace(/(?:^|\s)'[^']{0,120}'(?=$|\s|[.,!?;:])/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!s) return null;

  // Angry: explicit anger emoji OR stern safety refusal / urgent danger warning (never plain logs/explanations).
  if (
    /[😡😤💢]/u.test(s) ||
    /^(?:blocked for safety|action blocked for safety|refused for safety|security alert[!:]|danger[!:])/i.test(s) ||
    /\bi cannot bypass (?:that|this|safety|security|confirmation)\b/i.test(s)
  ) {
    return "angry";
  }

  // Crying: explicit crying/heartbreak emoji OR genuine deep sympathy/loss (never ordinary Wi-Fi/API errors).
  if (
    /[😭😢💔]/u.test(s) ||
    /\b(?:my condolences|i['’]m so sorry for your loss|that is heartbreaking|that['’]s heartbreaking|deeply sorry to hear that)\b/i.test(
      s,
    )
  ) {
    return "crying";
  }

  // Laughing: explicit laugh emoji OR genuine conversational laughter not negated/explained.
  if (
    /[😂🤣]/u.test(s) ||
    (/^(?:haha+|hehe+|lo+l)\b/i.test(s) && !/\b(?:don['’]t|never|avoid|say)\s+(?:haha|hehe|lol)\b/i.test(s)) ||
    (/\b(?:that made me laugh|that cracked me up|that['’]s hilarious)\b/i.test(s) &&
      !/\b(?:not|never|isn['’]t)\s+(?:funny|hilarious)\b/i.test(s))
  ) {
    return "laughing";
  }

  return null;
}

const BLIP_STATE_DESCRIPTIONS: Record<BlipState, string> = {
  idle: "Standing by — ready when you speak or tap.",
  listening: "Listening for your voice command.",
  thinking: "Reasoning about your request.",
  processing: "Executing an approved action or tool step.",
  speaking: "Speaking a response aloud.",
  attention: "Needs your attention — approval, alert, or safety check.",
  tapped: "Hi! Tap to talk or inspect live status.",
  sleeping: "Resting in low-power standby after inactivity.",
  angry: "Flagged a safety refusal or urgent warning.",
  laughing: "Reacting to a lighthearted moment.",
  crying: "Expressing sympathy for a difficult moment.",
};

/** Honest human-readable explanation for each of the 11 Blip states. */
export function describeBlipState(state: BlipState, detail?: string): string {
  if (detail && detail.trim()) return detail.trim();
  return BLIP_STATE_DESCRIPTIONS[state] ?? BLIP_STATE_DESCRIPTIONS.idle;
}

/**
 * ASTRA Gesture Policy & False-Trigger Protection.
 * Extends the existing MediaPipe `GestureCameraService.kt` + `src/gestures/` stack
 * without duplicating recognition or camera lifecycle code.
 */

export interface GestureRule {
  gesture: string;
  action: "stop" | "mute_toggle" | "wake" | "scroll_down" | "scroll_up" | "none";
  minConfidence: number;
  cooldownMs: number;
  blipFeedback: "attention" | "listening" | "idle";
}

export const DEFAULT_GESTURE_RULES: GestureRule[] = [
  { gesture: "Open_Palm", action: "stop", minConfidence: 0.78, cooldownMs: 1200, blipFeedback: "attention" },
  { gesture: "Closed_Fist", action: "mute_toggle", minConfidence: 0.80, cooldownMs: 1500, blipFeedback: "attention" },
  { gesture: "Thumb_Up", action: "wake", minConfidence: 0.75, cooldownMs: 1500, blipFeedback: "listening" },
  { gesture: "Pointing_Up", action: "scroll_up", minConfidence: 0.75, cooldownMs: 800, blipFeedback: "idle" },
  { gesture: "Victory", action: "scroll_down", minConfidence: 0.75, cooldownMs: 800, blipFeedback: "idle" },
];

export class GestureGate {
  private lastFired = new Map<string, number>();

  evaluate(
    gesture: string,
    confidence: number,
    rules: GestureRule[] = DEFAULT_GESTURE_RULES,
    nowMs = Date.now(),
  ): GestureRule | null {
    const rule = rules.find((r) => r.gesture === gesture && r.action !== "none");
    if (!rule) return null;
    if (!Number.isFinite(confidence) || confidence < rule.minConfidence) return null;
    const prev = this.lastFired.get(rule.gesture);
    if (prev !== undefined && nowMs - prev < rule.cooldownMs) return null;
    this.lastFired.set(rule.gesture, nowMs);
    return rule;
  }

  reset(): void {
    this.lastFired.clear();
  }
}

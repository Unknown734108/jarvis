/**
 * ASTRA Zero-LLM Local Command Router.
 *
 * Handles immediate everyday commands in <50ms without calling any cloud LLM.
 * Every device action lowers to a standard `ActionSpec` so it flows through
 * the single dispatch chokepoint (`tools/dispatch.ts`) — never a second path.
 *
 * Clean-room design inspired by Orbit-Assistant LocalCommandRouter (MPL-2.0)
 * and JudeJulius/jarvis FastCommandRouter (GPL-3.0). No source code copied.
 */

import type { ActionSpec } from "./types";
import { normalizeLocalMultilingualCommand } from "./multilingual";

export type LocalRouteResult =
  | { kind: "stop" }
  | { kind: "answer"; text: string; action: string }
  | { kind: "dispatch"; spec: ActionSpec; label: string; action: string };

const EMERGENCY_STOP_RE =
  /^(?:hey\s+(?:astra|jarvis)[,\s]+)?(?:stop|cancel|abort|never\s*mind|shut\s*up|be\s*quiet|quiet|hush|halt|freeze)(?:\s+(?:everything|all|now|it|that|talking|speaking|listening))?[.!?]*$/i;

export function isEmergencyStop(input: string): boolean {
  const trimmed = (input ?? "").trim();
  if (EMERGENCY_STOP_RE.test(trimmed)) return true;
  return normalizeLocalMultilingualCommand(trimmed) === "stop";
}

/**
 * Safe recursive-descent arithmetic evaluator (NO eval / Function).
 * Supports +, -, *, /, %, ^, parentheses, and decimals.
 */
function evalArithmetic(expr: string): number | null {
  const cleaned = expr
    .toLowerCase()
    .replace(/×|x(?=\s*\d)|times|multiplied\s+by/g, "*")
    .replace(/÷|divided\s+by|over/g, "/")
    .replace(/plus/g, "+")
    .replace(/minus/g, "-")
    .replace(/mod(?:ulo)?/g, "%")
    .replace(/\s+/g, "");

  if (!/^[0-9+\-*/().%^]+$/.test(cleaned) || !/\d/.test(cleaned)) return null;

  let pos = 0;
  const peek = () => cleaned[pos];
  const eat = () => cleaned[pos++];

  function parseNumber(): number | null {
    const start = pos;
    let dots = 0;
    while (pos < cleaned.length && (/[0-9]/.test(cleaned[pos]) || cleaned[pos] === ".")) {
      if (cleaned[pos] === ".") dots += 1;
      if (dots > 1) return null;
      pos += 1;
    }
    if (pos === start) return null;
    const n = Number(cleaned.slice(start, pos));
    return Number.isFinite(n) ? n : null;
  }

  function parsePrimary(): number | null {
    if (peek() === "+") {
      eat();
      return parsePrimary();
    }
    if (peek() === "-") {
      eat();
      const v = parsePrimary();
      return v === null ? null : -v;
    }
    if (peek() === "(") {
      eat();
      const v = parseExpr();
      if (v === null || eat() !== ")") return null;
      return v;
    }
    return parseNumber();
  }

  function parsePow(): number | null {
    let left = parsePrimary();
    if (left === null) return null;
    while (peek() === "^") {
      eat();
      const right = parsePow();
      if (right === null) return null;
      left = Math.pow(left, right);
    }
    return Number.isFinite(left) ? left : null;
  }

  function parseTerm(): number | null {
    let left = parsePow();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = eat();
      const right = parsePow();
      if (right === null) return null;
      if ((op === "/" || op === "%") && right === 0) return null;
      left = op === "*" ? left * right : op === "/" ? left / right : left % right;
    }
    return Number.isFinite(left) ? left : null;
  }

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = eat();
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return Number.isFinite(left) ? left : null;
  }

  const result = parseExpr();
  return pos === cleaned.length && result !== null && Number.isFinite(result) ? result : null;
}

function tryMath(text: string): LocalRouteResult | null {
  const pct = text.match(
    /^(?:what(?:'s| is)\s+)?(\d+(?:\.\d+)?)\s*(?:%|percent)\s+of\s+(\d+(?:\.\d+)?)\??$/i,
  );
  if (pct) {
    const a = Number(pct[1]);
    const b = Number(pct[2]);
    const val = (a / 100) * b;
    return {
      kind: "answer",
      action: "calculate",
      text: `${a}% of ${b} is ${Number(val.toFixed(6))}.`,
    };
  }
  const m = text.match(/^(?:what(?:'s| is)|calculate|compute|solve)\s+(.+?)\??$/i);
  if (!m) return null;
  const val = evalArithmetic(m[1]);
  if (val === null) return null;
  return {
    kind: "answer",
    action: "calculate",
    text: `${Number(val.toFixed(6))}.`,
  };
}

/**
 * Attempt to resolve `rawInput` locally with zero LLM calls.
 * Returns `null` when the request should proceed to the cloud route ladder.
 */
export function routeLocally(rawInput: string, now = new Date()): LocalRouteResult | null {
  const original = (rawInput ?? "").trim();
  if (!original) return null;

  if (isEmergencyStop(original)) {
    return { kind: "stop" };
  }

  const text = normalizeLocalMultilingualCommand(original) ?? original;
  const clean = text.replace(/[.!?]+$/, "").trim();
  const lower = clean.toLowerCase();

  // Instant time & date queries
  if (/^(?:what(?:'s| is)\s+the\s+time|what\s+time\s+is\s+it|tell\s+me\s+the\s+time|current\s+time)$/i.test(lower)) {
    const formatted = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return { kind: "answer", action: "get_time", text: `It's ${formatted}.` };
  }

  if (
    /^(?:what(?:'s| is)\s+(?:today'?s\s+date|the\s+date(?: today)?|today)|what\s+day\s+is\s+(?:it|today))$/i.test(
      lower,
    )
  ) {
    const formatted = now.toLocaleDateString([], {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
    return { kind: "answer", action: "get_date", text: `Today is ${formatted}.` };
  }

  // Safe local arithmetic
  const math = tryMath(clean);
  if (math) return math;

  // Instant call state check (Direct Connect)
  if (/^(?:is\s+anyone\s+calling|who(?:'s| is)\s+calling|check\s+call\s+status|call\s+status|am\s+i\s+in\s+a\s+call)$/i.test(lower)) {
    return {
      kind: "dispatch",
      action: "call_status",
      label: "Checking call status",
      spec: { type: "call_action", action: "status" },
    };
  }

  // Direct device actions (lowered to single dispatcher's device_action spec)
  const deviceRules: Array<[RegExp, string, string]> = [
    [/^(?:turn\s+on|switch\s+on|enable)\s+(?:the\s+)?(?:flashlight|torch)$/i, "flashlight_on", "Turning flashlight on"],
    [/^(?:turn\s+off|switch\s+off|disable)\s+(?:the\s+)?(?:flashlight|torch)$/i, "flashlight_off", "Turning flashlight off"],
    [/^(?:turn\s+on|enable)\s+(?:do\s+not\s+disturb|dnd)$/i, "dnd_on", "Turning Do Not Disturb on"],
    [/^(?:turn\s+off|disable)\s+(?:do\s+not\s+disturb|dnd)$/i, "dnd_off", "Turning Do Not Disturb off"],
    [/^(?:put\s+(?:the\s+)?phone\s+on\s+)?silent(?:\s+mode)?$/i, "ringer_silent", "Setting phone to silent"],
    [/^(?:put\s+(?:the\s+)?phone\s+on\s+)?vibrate(?:\s+mode)?$/i, "ringer_vibrate", "Setting phone to vibrate"],
    [/^(?:normal\s+ringer|unmute\s+ringer|ring\s+mode)$/i, "ringer_normal", "Restoring ringer"],
    [/^(?:volume\s+up|turn\s+(?:it|the\s+volume)\s+up|louder)$/i, "volume_up", "Raising volume"],
    [/^(?:volume\s+down|turn\s+(?:it|the\s+volume)\s+down|quieter|softer)$/i, "volume_down", "Lowering volume"],
    [/^(?:mute|mute\s+(?:the\s+)?(?:volume|media|audio|sound))$/i, "mute", "Muting audio"],
    [/^(?:unmute|unmute\s+(?:the\s+)?(?:volume|media|audio|sound))$/i, "unmute", "Unmuting audio"],
    [/^(?:pause|pause\s+(?:the\s+)?(?:music|media|song|audio|playback))$/i, "media_pause", "Pausing media"],
    [/^(?:resume|play\s+music|resume\s+(?:the\s+)?(?:music|media|playback))$/i, "media_play", "Resuming media"],
    [/^(?:next\s+(?:song|track)|skip(?:\s+track|\s+song)?)$/i, "media_next", "Skipping to next track"],
    [/^(?:previous\s+(?:song|track)|go\s+back\s+a\s+track|last\s+song)$/i, "media_previous", "Going to previous track"],
    [/^(?:turn\s+on|enable)\s+auto[- ]?rotate$/i, "auto_rotate_on", "Enabling auto-rotate"],
    [/^(?:turn\s+off|disable)\s+auto[- ]?rotate$/i, "auto_rotate_off", "Disabling auto-rotate"],
    [/^(?:lock\s+(?:the\s+)?(?:screen|phone))$/i, "lock_screen", "Locking screen"],
  ];

  for (const [re, action, label] of deviceRules) {
    if (re.test(lower)) {
      return {
        kind: "dispatch",
        action,
        label,
        spec: { type: "device", do: action },
      };
    }
  }

  // Direct single-app launch ("open Spotify", "launch Camera") — excludes compound requests
  const openApp = clean.match(/^(?:open|launch|start)\s+(?:the\s+)?([A-Za-z0-9][A-Za-z0-9 .+-]{1,32})$/i);
  if (
    openApp &&
    !/\b(?:and|then|to|for|with|in|from|on|settings|timer|alarm|reminder|website|page|link|url|file|folder)\b/i.test(
      openApp[1],
    )
  ) {
    const app = openApp[1].trim();
    return {
      kind: "dispatch",
      action: "open_app",
      label: `Opening ${app}`,
      spec: { type: "open_app", target: app },
    };
  }

  return null;
}

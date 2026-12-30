/**
 * ASTRA Track 7 — Smart Notification Intelligence.
 * Classifies notifications safely with OTP redaction, dedupe, quiet-hours awareness,
 * prompt-injection fencing, and strict NO auto-reply enforcement.
 */

import { fenceUntrustedContent } from "./injectionGuard";
import { redactSensitiveText } from "./safety";

export type NotificationPriority = "urgent" | "normal" | "low" | "muted";

export interface RawNotificationInput {
  id: string;
  pkg: string;
  title: string;
  body: string;
  ts: number;
}

export interface TriagedNotification {
  id: string;
  pkg: string;
  priority: NotificationPriority;
  safeTitle: string;
  safeBody: string;
  promptContext: string;
  suppressedByQuietHours: boolean;
  /** Security invariant: notifications NEVER trigger automatic replies. */
  canAutoReply: false;
  reason: string;
}

const URGENT_RE = /\b(?:urgent|emergency|missed call|alarm|hospital|sos)\b/i;
const LOW_RE = /\b(?:sale|discount|offer|promo|newsletter|digest|unsubscribe|liked your)\b/i;

export function triageNotification(
  n: RawNotificationInput,
  opts?: { mutedPackages?: Set<string>; inQuietHours?: boolean },
): TriagedNotification {
  const safeTitle = redactSensitiveText(n.title ?? "").slice(0, 100);
  const safeBody = redactSensitiveText(n.body ?? "").slice(0, 280);
  const combined = `${safeTitle} ${safeBody}`;
  const muted = opts?.mutedPackages?.has(n.pkg) ?? false;

  let priority: NotificationPriority = "normal";
  let reason = "Standard notification.";
  if (muted) {
    priority = "muted";
    reason = "Package is muted by user.";
  } else if (URGENT_RE.test(combined)) {
    priority = "urgent";
    reason = "Matched urgent keyword.";
  } else if (LOW_RE.test(combined)) {
    priority = "low";
    reason = "Promotional or low-priority update.";
  }

  const suppressedByQuietHours = Boolean(opts?.inQuietHours) && priority !== "urgent";
  const promptContext = fenceUntrustedContent("notification", `${safeTitle}: ${safeBody}`);

  return {
    id: n.id,
    pkg: n.pkg,
    priority,
    safeTitle,
    safeBody,
    promptContext,
    suppressedByQuietHours,
    canAutoReply: false,
    reason: suppressedByQuietHours ? `${reason} Suppressed during quiet hours.` : reason,
  };
}

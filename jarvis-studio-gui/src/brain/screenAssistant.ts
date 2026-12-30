/**
 * User-triggered single-shot Screen Understanding orchestrator.
 *
 * Strictly enforces:
 *   1. Accessibility safe text tree FIRST (zero screenshot needed when readable).
 *   2. Sensitive/password/banking/UPI screen blocking via `planScreenUnderstanding`.
 *   3. Single-shot MediaProjection ONLY on explicit user action (`requestConsent` -> `consume(false)`).
 *   4. Always releases native screenshot bytes immediately after consumption.
 *   5. Never runs silently or in the background.
 */

import {
  offlineOcrBridge,
  screenCaptureBridge,
  screenPrivacyBridge,
} from "./platform/phase3Bridge";
import { planScreenUnderstanding, type ScreenContextPlan } from "./vision";
import { recordActivityEvent } from "./eventLogSync";

export interface ScreenInspectionResult {
  ok: boolean;
  source: "accessibility_only" | "on_device" | "gemini_vision" | "blocked" | "unavailable";
  text: string;
  imageBase64?: string;
  imageMime?: string;
  summary: string;
  plan?: ScreenContextPlan;
  needsConsent?: boolean;
}

export async function inspectCurrentScreenSafe(): Promise<ScreenInspectionResult> {
  const safe = await screenPrivacyBridge.safeText();
  if (!safe.ok) {
    return {
      ok: false,
      source: safe.code === "not_on_device" ? "unavailable" : "blocked",
      text: "",
      summary: safe.summary || "Safe screen text unavailable (turn on Accessibility or run on Android).",
    };
  }
  if (safe.covered) {
    void recordActivityEvent({
      category: "system",
      title: "Screen inspection blocked",
      detail: "Sensitive screen detected (password/banking/payment); content withheld.",
      outcome: "cancelled",
      dedupeKey: "screen_blocked",
    });
    return {
      ok: false,
      source: "blocked",
      text: "",
      summary: "Screen inspection blocked on a sensitive password, banking, or payment screen.",
    };
  }
  const text = String(safe.text || "").trim();
  const plan = planScreenUnderstanding({ accessibilityText: text });
  if (plan.allowed && plan.source === "accessibility_only") {
    void recordActivityEvent({
      category: "task",
      title: "Screen text read (on-device)",
      detail: `Read ${text.length} chars via Accessibility tree without taking a screenshot.`,
      outcome: "succeeded",
      dedupeKey: `screen_a11y_${Math.floor(Date.now() / 10000)}`,
    });
    return {
      ok: true,
      source: "accessibility_only",
      text,
      summary: plan.reason,
      plan,
    };
  }
  return {
    ok: false,
    source: "blocked",
    text,
    summary: plan.reason,
    plan,
    needsConsent: Boolean(plan.needsUserConsent),
  };
}

/**
 * Explicitly user-triggered single-shot visual capture. Calls `consume(false)` ONLY
 * after consent returns `ok: true` and clears the native cache immediately afterwards.
 */
export async function captureAndAnalyzeScreenOnce(opts?: {
  script?: "latin" | "devanagari";
  userConsentedCloudVision?: boolean;
}): Promise<ScreenInspectionResult> {
  const status = await screenCaptureBridge.status();
  if (status.code === "not_on_device") {
    return {
      ok: false,
      source: "unavailable",
      text: "",
      summary: "Single-shot screen capture is only available inside the Android app.",
    };
  }
  if (status.deviceLocked || status.sensitivePackage) {
    return {
      ok: false,
      source: "blocked",
      text: "",
      summary: status.summary || "Screen capture blocked on locked or sensitive screen.",
    };
  }
  const consent = await screenCaptureBridge.requestConsent();
  if (!consent.ok) {
    return {
      ok: false,
      source: "blocked",
      text: "",
      summary: consent.summary || "Screen capture consent was declined.",
      needsConsent: true,
    };
  }
  let frame: Awaited<ReturnType<typeof screenCaptureBridge.consume>> | null = null;
  try {
    frame = await screenCaptureBridge.consume(false);
    if (!frame.ok || !frame.base64) {
      return {
        ok: false,
        source: "unavailable",
        text: "",
        summary: frame.summary || "No approved screen frame was captured.",
      };
    }
    const base64 = frame.base64;
    const ocr = await offlineOcrBridge.recognize({
      base64,
      script: opts?.script ?? "latin",
    });
    const ocrText = ocr.ok ? String(ocr.text || "").trim() : "";

    if (opts?.userConsentedCloudVision) {
      const plan = planScreenUnderstanding({
        imageBase64: base64,
        onDeviceOcrText: ocrText || undefined,
        userConsentedVisual: true,
      });
      void recordActivityEvent({
        category: "task",
        title: "Single-shot screen capture (Vision)",
        detail: "User approved one frame; native buffer cleared immediately.",
        outcome: plan.allowed ? "succeeded" : "cancelled",
        dedupeKey: `screen_vision_${Math.floor(Date.now() / 5000)}`,
      });
      return {
        ok: plan.allowed,
        source: plan.allowed ? "gemini_vision" : "blocked",
        text: ocrText,
        imageBase64: plan.allowed ? base64 : undefined,
        imageMime: frame.mime || "image/jpeg",
        summary: plan.reason,
        plan,
      };
    }

    const plan = planScreenUnderstanding({
      onDeviceOcrText: ocrText || undefined,
      imageBase64: base64,
      userConsentedVisual: false,
    });
    void recordActivityEvent({
      category: "task",
      title: "Single-shot screen OCR (on-device)",
      detail: ocrText
        ? `Extracted ${ocrText.length} chars locally; frame discarded.`
        : "Captured frame but no readable text detected; frame discarded.",
      outcome: ocrText ? "succeeded" : "info",
      dedupeKey: `screen_ocr_${Math.floor(Date.now() / 5000)}`,
    });
    return {
      ok: Boolean(ocrText),
      source: ocrText ? "on_device" : "blocked",
      text: ocrText,
      summary: ocrText
        ? "On-device OCR complete. Screenshot cleared from memory."
        : ocr.summary || "No readable text found on screen. Screenshot cleared from memory.",
      plan,
      needsConsent: !ocrText,
    };
  } finally {
    // Defense-in-depth: guarantee cached frame is wiped on any exit path.
    if (!frame?.ok) {
      void screenCaptureBridge.consume(true).catch(() => {});
    }
  }
}

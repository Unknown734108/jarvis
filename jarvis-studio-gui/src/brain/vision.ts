/**
 * ASTRA Track 4 — Screen Understanding, Camera VQA & Hybrid OCR Policy.
 *
 * Architectural rules:
 *   1. Accessibility text tree is ALWAYS attempted first (zero capture consent needed).
 *   2. MediaProjection single-shot capture requires explicit user consent per frame.
 *   3. Sensitive / password-covered screens are blocked before any cloud call.
 *   4. Hybrid OCR: pluggable on-device provider first (ML Kit Text Recognition is NOT
 *      bundled yet due to offline build/APK-size review gate); Gemini Vision is strictly
 *      optional and requires explicit user consent before uploading an image.
 *   5. All extracted screen/OCR text is fenced with `fenceUntrustedContent()` before
 *      entering any LLM prompt.
 */

import { fenceUntrustedContent } from "./injectionGuard";

export type OcrBackend = "on_device" | "gemini_vision" | "accessibility_only";

export interface ScreenContextInput {
  activePackage?: string;
  accessibilityText?: string;
  hasPasswordField?: boolean;
  userConsentedVisual?: boolean;
  onDeviceOcrText?: string;
  imageBase64?: string;
}

export interface ScreenContextPlan {
  allowed: boolean;
  reason: string;
  source: OcrBackend | "blocked";
  promptContext?: string;
  needsUserConsent?: boolean;
  mayUploadImage: boolean;
}

export const HYBRID_OCR_STATUS = {
  mlKitBundled: false,
  mlKitPlayServicesIntegrated: true,
  artifact: "com.google.android.gms:play-services-mlkit-text-recognition:19.0.1",
  devanagariArtifact: "com.google.android.gms:play-services-mlkit-text-recognition-devanagari:16.0.1",
  apkSizeImpact: "~520 KB combined stubs (zero bundled .so binaries, 16 KB page-size safe)",
  note:
    "Unbundled Google Play Services ML Kit Latin and Devanagari (Hindi) OCR are integrated via `recognize_text_offline` with script selection. First use requires Play Services model download; Accessibility text-tree extraction works immediately offline, and Gemini Vision runs only with explicit per-request consent.",
} as const;

const SENSITIVE_PKG_RE =
  /(?:authenticator|keyguard|biometric|password|1password|bitwarden|keepass|bank|upi|gpay|phonepe|paytm)/i;

/** Build a privacy-safe screen context plan following Accessibility-first rules. */
export function planScreenUnderstanding(input: ScreenContextInput): ScreenContextPlan {
  const pkg = (input.activePackage ?? "").trim();
  if (input.hasPasswordField || (pkg && SENSITIVE_PKG_RE.test(pkg))) {
    return {
      allowed: false,
      reason: "Sensitive password, authenticator, or payment screen detected — capture blocked.",
      source: "blocked",
      mayUploadImage: false,
    };
  }

  const a11y = (input.accessibilityText ?? "").trim();
  if (a11y.length >= 24 && !input.imageBase64) {
    return {
      allowed: true,
      reason: "Using on-device Accessibility text tree (no screenshot needed).",
      source: "accessibility_only",
      promptContext: fenceUntrustedContent("screen", a11y),
      mayUploadImage: false,
    };
  }

  const ocr = (input.onDeviceOcrText ?? "").trim();
  if (ocr.length > 0 && !input.userConsentedVisual) {
    return {
      allowed: true,
      reason: "Using on-device OCR text (image stays local).",
      source: "on_device",
      promptContext: fenceUntrustedContent("ocr", ocr),
      mayUploadImage: false,
    };
  }

  if (input.imageBase64) {
    if (!input.userConsentedVisual) {
      return {
        allowed: false,
        reason: "Explicit user consent is required before sending a screenshot or camera image to Gemini Vision.",
        source: "blocked",
        needsUserConsent: true,
        mayUploadImage: false,
      };
    }
    return {
      allowed: true,
      reason: "User approved single-shot visual reasoning via Gemini Vision.",
      source: "gemini_vision",
      promptContext: a11y ? fenceUntrustedContent("screen", a11y) : undefined,
      mayUploadImage: true,
    };
  }

  return {
    allowed: false,
    reason: "No readable screen text available. Request single-shot capture consent to inspect visually.",
    source: "blocked",
    needsUserConsent: true,
    mayUploadImage: false,
  };
}

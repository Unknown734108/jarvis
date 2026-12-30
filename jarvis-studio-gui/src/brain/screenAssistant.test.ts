import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  safeText: vi.fn(),
  status: vi.fn(),
  requestConsent: vi.fn(),
  consume: vi.fn(),
  recognize: vi.fn(),
  recordActivityEvent: vi.fn(async () => ({ recorded: true, nativeSynced: true })),
}));

vi.mock("./platform/phase3Bridge", () => ({
  screenPrivacyBridge: { safeText: mocks.safeText },
  screenCaptureBridge: {
    status: mocks.status,
    requestConsent: mocks.requestConsent,
    consume: mocks.consume,
  },
  offlineOcrBridge: { recognize: mocks.recognize },
}));

vi.mock("./eventLogSync", () => ({
  recordActivityEvent: mocks.recordActivityEvent,
}));

import { captureAndAnalyzeScreenOnce, inspectCurrentScreenSafe } from "./screenAssistant";

describe("screenAssistant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consume.mockResolvedValue({ ok: false, summary: "cleared" });
  });

  it("reads readable Accessibility text first without capturing a screenshot", async () => {
    mocks.safeText.mockResolvedValue({ ok: true, covered: false, text: "Battery 82% · Wi-Fi connected" });

    const res = await inspectCurrentScreenSafe();
    expect(res.ok).toBe(true);
    expect(res.source).toBe("accessibility_only");
    expect(res.text).toContain("Battery 82%");
    expect(mocks.requestConsent).not.toHaveBeenCalled();
    expect(mocks.consume).not.toHaveBeenCalled();
  });

  it("blocks inspection on sensitive password or banking screens", async () => {
    mocks.safeText.mockResolvedValue({ ok: true, covered: true, text: "UPI PIN" });

    const res = await inspectCurrentScreenSafe();
    expect(res.ok).toBe(false);
    expect(res.source).toBe("blocked");
    expect(res.text).toBe("");
    expect(mocks.recordActivityEvent).toHaveBeenCalled();
  });

  it("runs single-shot OCR locally and never returns imageBase64 without cloud opt-in", async () => {
    mocks.status.mockResolvedValue({ ok: true, deviceLocked: false, sensitivePackage: false });
    mocks.requestConsent.mockResolvedValue({ ok: true, summary: "consented" });
    mocks.consume.mockResolvedValue({ ok: true, base64: "AAAA", mime: "image/jpeg" });
    mocks.recognize.mockResolvedValue({ ok: true, text: "Invoice total Rs 499" });

    const res = await captureAndAnalyzeScreenOnce({ script: "latin", userConsentedCloudVision: false });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("on_device");
    expect(res.text).toBe("Invoice total Rs 499");
    expect(res.imageBase64).toBeUndefined();
    expect(mocks.consume).toHaveBeenCalledWith(false);
    expect(mocks.recognize).toHaveBeenCalledWith({ base64: "AAAA", script: "latin" });
  });

  it("allows cloud Vision image only when user explicitly opted in", async () => {
    mocks.status.mockResolvedValue({ ok: true, deviceLocked: false, sensitivePackage: false });
    mocks.requestConsent.mockResolvedValue({ ok: true, summary: "consented" });
    mocks.consume.mockResolvedValue({ ok: true, base64: "BBBB", mime: "image/jpeg" });
    mocks.recognize.mockResolvedValue({ ok: true, text: "Chart" });

    const res = await captureAndAnalyzeScreenOnce({ script: "latin", userConsentedCloudVision: true });
    expect(res.ok).toBe(true);
    expect(res.source).toBe("gemini_vision");
    expect(res.imageBase64).toBe("BBBB");
  });

  it("clears native frame cache in finally when consume(false) fails", async () => {
    mocks.status.mockResolvedValue({ ok: true, deviceLocked: false, sensitivePackage: false });
    mocks.requestConsent.mockResolvedValue({ ok: true, summary: "consented" });
    mocks.consume.mockResolvedValueOnce({ ok: false, summary: "empty" });

    const res = await captureAndAnalyzeScreenOnce();
    expect(res.ok).toBe(false);
    expect(mocks.consume).toHaveBeenNthCalledWith(1, false);
    expect(mocks.consume).toHaveBeenNthCalledWith(2, true);
  });

  it("stops immediately if user declines MediaProjection consent", async () => {
    mocks.status.mockResolvedValue({ ok: true, deviceLocked: false, sensitivePackage: false });
    mocks.requestConsent.mockResolvedValue({ ok: false, summary: "User cancelled" });

    const res = await captureAndAnalyzeScreenOnce();
    expect(res.ok).toBe(false);
    expect(res.needsConsent).toBe(true);
    expect(mocks.consume).not.toHaveBeenCalled();
  });
});

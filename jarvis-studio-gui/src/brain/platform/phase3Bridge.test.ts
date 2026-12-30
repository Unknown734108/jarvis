import { beforeEach, describe, expect, it, vi } from "vitest";

const mockInvoke = vi.fn();
let mockInTauri = true;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("../tools/httpClient", () => ({
  inTauri: () => mockInTauri,
}));

import {
  companionMoodBridge,
  eventLogBridge,
  offlineOcrBridge,
  reminderAlarmsBridge,
  screenCaptureBridge,
  screenPrivacyBridge,
  voiceAuthBridge,
} from "./phase3Bridge";

describe("Phase 3 native-to-JS IPC bridges", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInTauri = true;
  });

  it("returns honest not_on_device outside Tauri without calling invoke", async () => {
    mockInTauri = false;
    const res = await voiceAuthBridge.status();
    expect(res.ok).toBe(false);
    expect(res.code).toBe("not_on_device");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("routes all 9 commands to exact plugin:phone|* names with safe payloads", async () => {
    mockInvoke.mockResolvedValue({ ok: true, summary: "ok" });

    await screenCaptureBridge.status();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|screen_capture_status", undefined);

    await screenCaptureBridge.requestConsent();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|screen_capture_request", undefined);

    await screenCaptureBridge.consume(true);
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|screen_capture_consume", { clearOnly: true });

    await voiceAuthBridge.status();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|voice_auth_action", { action: "status", profileId: "" });

    await voiceAuthBridge.deleteProfile("g1");
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|voice_auth_action", { action: "delete", profileId: "g1" });

    await voiceAuthBridge.attemptEnroll();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|voice_auth_action", { action: "enroll", profileId: "" });

    await eventLogBridge.record({ category: "task", title: "Run", detail: "Done", outcome: "succeeded" });
    expect(mockInvoke).toHaveBeenCalledWith(
      "plugin:phone|event_log_action",
      expect.objectContaining({ action: "record", category: "task", title: "Run" }),
    );

    await reminderAlarmsBridge.upsert({ id: "r1", label: "Meds", triggerAtMs: 123456, recurringDaily: true });
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|reminder_alarms_sync", {
      action: "upsert",
      id: "r1",
      label: "Meds",
      triggerAtMs: 123456,
      recurringDaily: true,
    });

    await companionMoodBridge.get();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|companion_mood", undefined);

    await screenPrivacyBridge.safeText();
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|screen_safe_text", undefined);

    await offlineOcrBridge.recognize({ useLastCapture: true });
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|recognize_text_offline", {
      base64: "",
      useLastCapture: true,
      script: "latin",
    });

    await offlineOcrBridge.recognize({ base64: "abc", script: "devanagari" });
    expect(mockInvoke).toHaveBeenCalledWith("plugin:phone|recognize_text_offline", {
      base64: "abc",
      useLastCapture: false,
      script: "devanagari",
    });
  });

  it("handles native invoke errors gracefully without throwing", async () => {
    mockInvoke.mockRejectedValue(new Error("permission denied"));
    const res = await screenCaptureBridge.requestConsent();
    expect(res.ok).toBe(false);
    expect(res.code).toBe("invoke_error");
    expect(res.summary).toContain("permission denied");
  });
});

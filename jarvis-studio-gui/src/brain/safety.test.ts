import { describe, it, expect, beforeEach } from "vitest";
import {
  ActionAuditLog,
  classifyRisk,
  containsSensitiveSecret,
  redactSensitiveText,
} from "./safety";
import type { KV } from "./memory/store";

function memKv(): KV {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
}

describe("safety & risk classification", () => {
  it("classifies read-only and reversible actions as AUTO", () => {
    expect(classifyRisk("get_time").tier).toBe("AUTO");
    expect(classifyRisk("flashlight_on").tier).toBe("AUTO");
    expect(classifyRisk("call_status").tier).toBe("AUTO");
    expect(classifyRisk("media_pause").requiresConfirmation).toBe(false);
  });

  it("classifies outward and destructive actions as CONFIRM", () => {
    for (const a of ["send_whatsapp", "place_call", "call_answer", "delete_file", "phone_task"]) {
      const d = classifyRisk(a);
      expect(d.tier).toBe("CONFIRM");
      expect(d.requiresConfirmation).toBe(true);
      expect(d.allowed).toBe(true);
    }
  });

  it("defaults unknown actions to CONFIRM", () => {
    expect(classifyRisk("mystery_action").tier).toBe("CONFIRM");
  });

  it("denies prohibited actions regardless of tool name", () => {
    expect(classifyRisk("phone_task", "secretly record this conversation").tier).toBe("DENIED");
    expect(classifyRisk("phone_task", "transfer money to bob").allowed).toBe(false);
    expect(classifyRisk("read_notifications", "steal my otp code").tier).toBe("DENIED");
    expect(classifyRisk("open_app", "bypass lock screen pin").tier).toBe("DENIED");
  });

  it("redacts API keys, Bearer tokens, OTP assignments, and card numbers", () => {
    const raw =
      "key=AIzaSyDummySecretValue1234567890 gsk_abcdefghijklmnopqrstuvwx password: myPassword123 4111-1111-1111-1111";
    expect(containsSensitiveSecret(raw)).toBe(true);
    const cleaned = redactSensitiveText(raw);
    expect(cleaned).not.toContain("AIzaSyDummySecretValue1234567890");
    expect(cleaned).not.toContain("gsk_abcdefghijklmnopqrstuvwx");
    expect(cleaned).not.toContain("myPassword123");
    expect(cleaned).not.toContain("4111-1111-1111-1111");
  });

  it("stores bounded redacted audit log entries newest-first", () => {
    const log = new ActionAuditLog(memKv());
    log.record({
      action: "send_sms",
      tier: "CONFIRM",
      allowed: true,
      outcome: "succeeded",
      summary: "Sent token=supersecret123",
    });
    const list = log.list();
    expect(list).toHaveLength(1);
    expect(list[0].summary).not.toContain("supersecret123");
    expect(list[0].summary).toContain("[REDACTED]");
  });

  describe("audit cap", () => {
    beforeEach(() => {});
    it("caps stored entries at 200", () => {
      const log = new ActionAuditLog(memKv());
      for (let i = 0; i < 215; i++) {
        log.record({
          action: "get_time",
          tier: "AUTO",
          allowed: true,
          outcome: "succeeded",
          summary: `entry ${i}`,
        });
      }
      expect(log.list(300)).toHaveLength(200);
      expect(log.list(1)[0].summary).toBe("entry 214");
    });
  });
});

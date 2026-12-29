import { describe, it, expect } from "vitest";
import {
  formatCallSummary,
  missingDirectConnectPermissions,
  toCallToolResult,
} from "./directConnect";

describe("directConnect helpers", () => {
  it("formats ringing, active, and idle call states accurately", () => {
    expect(formatCallSummary({ ok: true, state: "ringing", displayName: "Mom" })).toBe(
      "Incoming call from Mom.",
    );
    expect(formatCallSummary({ ok: true, state: "offhook", numberMasked: "******3210" })).toBe(
      "Active call with ******3210.",
    );
    expect(formatCallSummary({ ok: true, state: "idle" })).toBe("No active call.");
  });

  it("reports missing permissions honestly", () => {
    expect(
      missingDirectConnectPermissions({
        canDetectState: true,
        canAnswerOrReject: false,
        canResolveContacts: true,
      }),
    ).toEqual(["ANSWER_PHONE_CALLS"]);
  });

  it("maps native failure safely to ToolResult", () => {
    expect(toCallToolResult(null).ok).toBe(false);
    expect(
      toCallToolResult({ ok: false, summary: "Need permission.", code: "needs_permission" }),
    ).toEqual({
      ok: false,
      summary: "Need permission.",
      data: { ok: false, summary: "Need permission.", code: "needs_permission" },
      error: "needs_permission",
    });
  });
});

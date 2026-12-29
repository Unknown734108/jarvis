import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkAllCoreApis,
  checkElevenLabsHealth,
  checkGeminiHealth,
  checkGroqHealth,
} from "./health";

describe("provider health checks", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports unconfigured providers cleanly without making network calls", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const results = await checkAllCoreApis({});
    expect(results.every((r) => !r.configured && !r.ok)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses header-only auth and never leaks keys in URLs or summaries", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const g = await checkGeminiHealth("AIzaFakeSecret123456");
    const q = await checkGroqHealth("gsk_FakeSecret123456");
    const e = await checkElevenLabsHealth("xi_FakeSecret123456");

    expect(g.ok && q.ok && e.ok).toBe(true);
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).not.toMatch(/AIzaFakeSecret|gsk_FakeSecret|xi_FakeSecret/);
      expect(init.method).toBe("GET");
    }
    expect(fetchMock.mock.calls[0][1].headers["x-goog-api-key"]).toBe("AIzaFakeSecret123456");
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer gsk_FakeSecret123456");
    expect(fetchMock.mock.calls[2][1].headers["xi-api-key"]).toBe("xi_FakeSecret123456");
    expect(g.summary + q.summary + e.summary).not.toMatch(/FakeSecret/);
  });

  it("reports rejected keys honestly on 401/403", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const res = await checkGroqHealth("gsk_bad");
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect(res.summary).toContain("rejected");
    expect(res.summary).not.toContain("gsk_bad");
  });
});

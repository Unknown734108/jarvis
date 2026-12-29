import { describe, it, expect } from "vitest";
import { LatencyMonitor } from "./latency";

describe("LatencyMonitor", () => {
  it("computes P50, P95, max, and over-budget counts accurately", () => {
    const mon = new LatencyMonitor(100);
    for (const ms of [100, 200, 300, 400, 500, 1200, 2400]) {
      mon.record("llm_first", ms, "groq");
    }
    const st = mon.stats("llm_first");
    expect(st.count).toBe(7);
    expect(st.p50).toBe(400);
    expect(st.p95).toBe(2400);
    expect(st.max).toBe(2400);
    expect(st.overBudgetCount).toBe(1);
  });

  it("tracks local vs cloud hit rate and caps ring buffer", () => {
    const mon = new LatencyMonitor(5);
    for (let i = 0; i < 10; i++) mon.record("local_route", i * 10);
    expect(mon.stats("local_route").count).toBe(5);
    mon.recordLocalHit();
    mon.recordLocalHit();
    mon.recordLocalHit();
    mon.recordCloudHit();
    expect(mon.summary().localHitRate).toBeCloseTo(0.75);
  });
});

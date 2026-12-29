/**
 * ASTRA Latency Telemetry & Performance Budgets.
 *
 * Tracks real step timings in a bounded in-memory ring buffer so we can inspect
 * P50 / P95 / P99, local-vs-cloud hit rates, and budget regressions without
 * adding network overhead or logging user content.
 */

export type LatencyStage =
  | "wake_to_ack"
  | "stt"
  | "local_route"
  | "llm_first"
  | "tool_exec"
  | "tts_start"
  | "total_turn";

export const LATENCY_BUDGET_MS: Record<LatencyStage, number> = {
  wake_to_ack: 1000,
  stt: 1200,
  local_route: 100,
  llm_first: 2000,
  tool_exec: 1500,
  tts_start: 900,
  total_turn: 2500,
};

export interface LatencySample {
  stage: LatencyStage;
  ms: number;
  ts: number;
  provider?: string;
  overBudget: boolean;
}

export interface StageStats {
  stage: LatencyStage;
  count: number;
  p50: number;
  p95: number;
  max: number;
  budgetMs: number;
  overBudgetCount: number;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export class LatencyMonitor {
  private samples: LatencySample[] = [];
  private localHits = 0;
  private cloudHits = 0;
  private readonly maxSamples: number;

  constructor(maxSamples = 250) {
    this.maxSamples = maxSamples;
  }

  record(stage: LatencyStage, ms: number, provider?: string): LatencySample {
    const safeMs = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : 0;
    const sample: LatencySample = {
      stage,
      ms: safeMs,
      ts: Date.now(),
      provider,
      overBudget: safeMs > LATENCY_BUDGET_MS[stage],
    };
    this.samples.push(sample);
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples);
    }
    return sample;
  }

  recordLocalHit(): void {
    this.localHits += 1;
  }

  recordCloudHit(): void {
    this.cloudHits += 1;
  }

  stats(stage: LatencyStage): StageStats {
    const values = this.samples
      .filter((s) => s.stage === stage)
      .map((s) => s.ms)
      .sort((a, b) => a - b);
    const budgetMs = LATENCY_BUDGET_MS[stage];
    return {
      stage,
      count: values.length,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      max: values.length ? values[values.length - 1] : 0,
      budgetMs,
      overBudgetCount: values.filter((v) => v > budgetMs).length,
    };
  }

  summary(): {
    localHits: number;
    cloudHits: number;
    localHitRate: number;
    stages: StageStats[];
  } {
    const total = this.localHits + this.cloudHits;
    const stages = (Object.keys(LATENCY_BUDGET_MS) as LatencyStage[]).map((s) => this.stats(s));
    return {
      localHits: this.localHits,
      cloudHits: this.cloudHits,
      localHitRate: total > 0 ? this.localHits / total : 0,
      stages,
    };
  }

  clear(): void {
    this.samples = [];
    this.localHits = 0;
    this.cloudHits = 0;
  }
}

export const sharedLatencyMonitor = new LatencyMonitor();

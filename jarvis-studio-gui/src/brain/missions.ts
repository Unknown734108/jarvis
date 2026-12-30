/**
 * ASTRA Track 6 — Autonomous Missions (Read-Only by Default).
 *
 * Persistent multi-step goal tracker with:
 *   - Explicit step, time, and token budgets
 *   - Read-only default mode (consequential steps enter `awaiting_approval`)
 *   - Pause / resume / cancel lifecycle
 *   - Process-death recovery (`markInterruptedRunning()`)
 *   - Zero hidden background execution
 */

import { sharedEventLog, type EventLogStore } from "./eventLog";
import { makeKV, readJson, writeJson, type KV } from "./memory/store";

export type MissionStatus =
  | "active"
  | "paused"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type MissionStepStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "skipped"
  | "cancelled";

export interface MissionStep {
  id: string;
  title: string;
  readOnly: boolean;
  status: MissionStepStatus;
  detail?: string;
}

export interface MissionBudget {
  maxSteps: number;
  maxDurationMs: number;
  maxTokens: number;
}

export interface Mission {
  id: string;
  goal: string;
  status: MissionStatus;
  readOnlyMode: boolean;
  budget: MissionBudget;
  tokensUsed: number;
  steps: MissionStep[];
  createdAt: number;
  updatedAt: number;
  lastError?: string;
}

const STORAGE_KEY = "jarvis.astra.missions.v1";
const MAX_MISSIONS = 50;

export const DEFAULT_MISSION_BUDGET: MissionBudget = {
  maxSteps: 8,
  maxDurationMs: 10 * 60_000,
  maxTokens: 12_000,
};

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export class MissionStore {
  private kv: KV;
  private eventLog: EventLogStore | null;

  constructor(kv?: KV, opts?: { eventLog?: EventLogStore | null }) {
    this.kv = kv ?? makeKV();
    this.eventLog = opts?.eventLog !== undefined ? opts.eventLog : kv ? null : sharedEventLog;
  }

  private emit(
    category: "mission" | "approval",
    title: string,
    detail: string,
    outcome: "succeeded" | "failed" | "pending" | "cancelled" | "info",
    ts: number,
  ): void {
    this.eventLog?.record({ ts, category, title, detail, outcome });
  }

  list(): Mission[] {
    const raw = readJson<unknown>(this.kv, STORAGE_KEY, []);
    return Array.isArray(raw) ? (raw as Mission[]) : [];
  }

  private save(items: Mission[]): void {
    writeJson(this.kv, STORAGE_KEY, items.slice(0, MAX_MISSIONS));
  }

  /** Create a new mission (strictly read-only by default). */
  create(
    goal: string,
    stepDefs: Array<{ title: string; readOnly?: boolean }>,
    opts?: { readOnlyMode?: boolean; budget?: Partial<MissionBudget>; now?: number },
  ): Mission {
    const now = opts?.now ?? Date.now();
    const budget: MissionBudget = {
      ...DEFAULT_MISSION_BUDGET,
      ...(opts?.budget ?? {}),
    };
    const readOnlyMode = opts?.readOnlyMode !== false;
    const clippedSteps = stepDefs.slice(0, Math.max(1, budget.maxSteps));
    const steps: MissionStep[] = clippedSteps.map((s) => ({
      id: makeId("ms"),
      title: s.title.trim().slice(0, 120),
      readOnly: s.readOnly !== false,
      status: "pending",
    }));
    const mission: Mission = {
      id: makeId("msn"),
      goal: goal.trim().slice(0, 240),
      status: "active",
      readOnlyMode,
      budget,
      tokensUsed: 0,
      steps,
      createdAt: now,
      updatedAt: now,
    };
    this.save([mission, ...this.list()]);
    this.emit(
      "mission",
      `Mission started: ${mission.goal}`,
      `${steps.length} step(s), read-only=${String(readOnlyMode)}.`,
      "info",
      now,
    );
    return mission;
  }

  /** Return the next runnable step, or transition to `awaiting_approval` if it mutates state. */
  nextStep(id: string, now = Date.now()): { mission: Mission | null; step: MissionStep | null; blockedReason?: string } {
    const list = this.list();
    const m = list.find((x) => x.id === id);
    if (!m) return { mission: null, step: null, blockedReason: "Mission not found." };
    if (m.status === "paused" || m.status === "cancelled" || m.status === "completed") {
      return { mission: m, step: null, blockedReason: `Mission is ${m.status}.` };
    }
    if (now - m.createdAt > m.budget.maxDurationMs) {
      m.status = "failed";
      m.lastError = "Time budget exceeded.";
      m.updatedAt = now;
      this.save(list);
      this.emit("mission", `Mission failed: ${m.goal}`, m.lastError, "failed", now);
      return { mission: m, step: null, blockedReason: m.lastError };
    }
    if (m.tokensUsed >= m.budget.maxTokens) {
      m.status = "failed";
      m.lastError = "Token budget exceeded.";
      m.updatedAt = now;
      this.save(list);
      this.emit("mission", `Mission failed: ${m.goal}`, m.lastError, "failed", now);
      return { mission: m, step: null, blockedReason: m.lastError };
    }
    const next = m.steps.find((s) => s.status === "pending" || s.status === "awaiting_approval");
    if (!next) {
      m.status = "completed";
      m.updatedAt = now;
      this.save(list);
      this.emit("mission", `Mission completed: ${m.goal}`, "All steps finished.", "succeeded", now);
      return { mission: m, step: null };
    }
    if (!next.readOnly && m.readOnlyMode) {
      next.status = "awaiting_approval";
      m.status = "awaiting_approval";
      m.updatedAt = now;
      this.save(list);
      this.emit(
        "approval",
        `Approval needed: ${next.title}`,
        `Mission "${m.goal}" paused before a state-changing step.`,
        "pending",
        now,
      );
      return {
        mission: m,
        step: next,
        blockedReason: "Approval required before executing a state-changing step.",
      };
    }
    next.status = "running";
    m.status = "active";
    m.updatedAt = now;
    this.save(list);
    return { mission: m, step: next };
  }

  approveStep(missionId: string, stepId: string, now = Date.now()): Mission | null {
    const list = this.list();
    const m = list.find((x) => x.id === missionId);
    const s = m?.steps.find((x) => x.id === stepId);
    if (!m || !s) return null;
    s.readOnly = true; // explicitly cleared once for this step
    s.status = "pending";
    m.status = "active";
    m.updatedAt = now;
    this.save(list);
    this.emit("approval", `Step approved: ${s.title}`, `Approved for mission "${m.goal}".`, "succeeded", now);
    return m;
  }

  completeStep(missionId: string, stepId: string, detail = "", tokensDelta = 0, now = Date.now()): Mission | null {
    const list = this.list();
    const m = list.find((x) => x.id === missionId);
    const s = m?.steps.find((x) => x.id === stepId);
    if (!m || !s) return null;
    s.status = "completed";
    s.detail = detail.slice(0, 200);
    m.tokensUsed += Math.max(0, tokensDelta);
    m.updatedAt = now;
    if (m.steps.every((st) => st.status === "completed" || st.status === "skipped")) {
      m.status = "completed";
      this.emit("mission", `Mission completed: ${m.goal}`, "All steps finished.", "succeeded", now);
    }
    this.save(list);
    return m;
  }

  setStatus(missionId: string, status: Extract<MissionStatus, "paused" | "active" | "cancelled">, now = Date.now()): Mission | null {
    const list = this.list();
    const m = list.find((x) => x.id === missionId);
    if (!m) return null;
    m.status = status;
    if (status === "cancelled") {
      for (const s of m.steps) {
        if (s.status === "pending" || s.status === "running" || s.status === "awaiting_approval") {
          s.status = "cancelled";
        }
      }
      this.emit("mission", `Mission cancelled: ${m.goal}`, "Cancelled by user.", "cancelled", now);
    }
    m.updatedAt = now;
    this.save(list);
    return m;
  }

  /** On app restart, mark previously running steps truthfully as interrupted. */
  markInterruptedRunning(now = Date.now()): number {
    const list = this.list();
    let count = 0;
    for (const m of list) {
      if (m.status === "active") {
        let hit = false;
        for (const s of m.steps) {
          if (s.status === "running") {
            s.status = "failed";
            s.detail = "Interrupted by app restart.";
            hit = true;
          }
        }
        if (hit) {
          m.status = "interrupted";
          m.updatedAt = now;
          this.emit("mission", `Mission interrupted: ${m.goal}`, "Interrupted by app restart.", "failed", now);
          count += 1;
        }
      }
    }
    if (count > 0) this.save(list);
    return count;
  }

  remove(missionId: string): void {
    this.save(this.list().filter((m) => m.id !== missionId));
  }
}

export const sharedMissionStore = new MissionStore(undefined, { eventLog: sharedEventLog });

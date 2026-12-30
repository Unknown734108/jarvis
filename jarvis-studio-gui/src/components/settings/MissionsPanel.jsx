/* MissionsPanel.jsx — Track 6 UI for src/brain/missions.ts (sharedMissionStore).
 * Read-only by default; shows honest step budgets, approval gates, pause/cancel,
 * and restart-interrupted states.
 */
import { useState } from "react";
import { Group } from "../Sheet";
import { sharedMissionStore } from "../../brain/missions";

const STATUS_CLASS = {
  active: "astra-chip--cyan",
  completed: "astra-chip--ok",
  awaiting_approval: "astra-chip--warn",
  paused: "",
  interrupted: "astra-chip--warn",
  failed: "astra-chip--danger",
  cancelled: "",
};

export default function MissionsPanel() {
  const [missions, setMissions] = useState(() => sharedMissionStore.list());
  const refresh = () => setMissions(sharedMissionStore.list());

  return (
    <div className="sp-sheet">
      <Group title="Autonomous missions (read-only default)">
        <p className="sp-desc">
          Missions decompose goals into budgeted steps. By default, ASTRA stops before any
          state-changing step until you approve it. No hidden background autonomy runs here.
        </p>
        <div className="astra-row-actions">
          <button type="button" className="sp-btn" onClick={refresh}>
            Refresh
          </button>
        </div>
        {missions.length === 0 ? (
          <p className="sp-desc" style={{ marginTop: 8 }}>
            No saved missions yet.
          </p>
        ) : (
          <div className="astra-kv-list" style={{ marginTop: 8 }}>
            {missions.map((m) => (
              <div className="astra-kv-row astra-kv-row--stack" key={m.id}>
                <div className="astra-kv-top">
                  <span className="sp-label">{m.goal}</span>
                  <span className={`astra-chip ${STATUS_CLASS[m.status] || ""}`}>
                    {m.status.replace("_", " ")}
                  </span>
                </div>
                <div className="sp-desc">
                  {m.steps.filter((s) => s.status === "completed").length}/{m.steps.length} steps ·{" "}
                  {m.tokensUsed}/{m.budget.maxTokens} tokens
                </div>
                <div className="astra-row-actions">
                  {m.status === "active" && (
                    <button
                      type="button"
                      className="sp-btn"
                      onClick={() => {
                        sharedMissionStore.setStatus(m.id, "paused");
                        refresh();
                      }}
                    >
                      Pause
                    </button>
                  )}
                  {m.status === "paused" && (
                    <button
                      type="button"
                      className="sp-btn"
                      onClick={() => {
                        sharedMissionStore.setStatus(m.id, "active");
                        refresh();
                      }}
                    >
                      Resume
                    </button>
                  )}
                  {(m.status === "active" || m.status === "paused" || m.status === "awaiting_approval") && (
                    <button
                      type="button"
                      className="sp-btn"
                      onClick={() => {
                        sharedMissionStore.setStatus(m.id, "cancelled");
                        refresh();
                      }}
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    className="sp-btn"
                    onClick={() => {
                      sharedMissionStore.remove(m.id);
                      refresh();
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Group>
    </div>
  );
}

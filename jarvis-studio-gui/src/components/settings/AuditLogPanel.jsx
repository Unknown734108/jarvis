/* AuditLogPanel.jsx — Real UI for src/brain/safety.ts (sharedAuditLog).
 * Shows timestamped, redacted action decisions and risk tiers (AUTO / CONFIRM / DENIED).
 */
import { useState } from "react";
import { Group } from "../Sheet";
import { sharedAuditLog } from "../../brain/safety";

const TIER_CLASS = {
  AUTO: "astra-chip--ok",
  CONFIRM: "astra-chip--warn",
  DENIED: "astra-chip--danger",
};

export default function AuditLogPanel() {
  const [entries, setEntries] = useState(() => sharedAuditLog.list(50));
  const [armed, setArmed] = useState(false);

  const clear = () => {
    if (!armed) return setArmed(true);
    sharedAuditLog.clear();
    setEntries([]);
    setArmed(false);
  };

  return (
    <div className="sp-sheet">
      <Group title="Action safety audit log">
        <p className="sp-desc">
          Sensitive strings are redacted locally before storage. Entries record what ASTRA
          classified and executed on this device.
        </p>
        <div className="astra-row-actions">
          <button
            type="button"
            className="sp-btn"
            onClick={() => setEntries(sharedAuditLog.list(50))}
          >
            Refresh
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              className={`sp-btn ${armed ? "astra-btn--danger" : ""}`}
              onClick={clear}
              onBlur={() => setArmed(false)}
            >
              {armed ? "Tap again to clear" : "Clear log"}
            </button>
          )}
        </div>
        {entries.length === 0 ? (
          <p className="sp-desc" style={{ marginTop: 8 }}>
            No audited actions recorded yet.
          </p>
        ) : (
          <div className="astra-kv-list" style={{ marginTop: 8 }}>
            {entries.map((e) => (
              <div className="astra-kv-row astra-kv-row--stack" key={e.id}>
                <div className="astra-kv-top">
                  <span className="sp-label">{e.action}</span>
                  <span className={`astra-chip ${TIER_CLASS[e.tier] || ""}`}>{e.tier}</span>
                </div>
                <div className="sp-desc">{e.summary}</div>
                <div className="astra-eyebrow">
                  {new Date(e.ts).toLocaleString()} · {e.outcome || (e.allowed ? "allowed" : "blocked")}
                </div>
              </div>
            ))}
          </div>
        )}
      </Group>
    </div>
  );
}

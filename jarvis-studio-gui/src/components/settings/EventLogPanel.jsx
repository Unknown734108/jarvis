/* EventLogPanel.jsx — Track 7 "What Did I Miss?" timeline for sharedEventLog. */
import { useMemo, useState } from "react";
import { Group } from "../Sheet";
import { sharedEventLog } from "../../brain/eventLog";
import { eventLogBridge } from "../../brain/platform/phase3Bridge";

const CATEGORIES = ["all", "task", "mission", "approval", "reminder", "system", "notification"];

export default function EventLogPanel() {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [tick, setTick] = useState(0);
  const [armed, setArmed] = useState(false);
  const [nativeNote, setNativeNote] = useState("");

  const [dayAgo, setDayAgo] = useState(() => Date.now() - 24 * 60 * 60 * 1_000);

  const refresh = () => {
    setDayAgo(Date.now() - 24 * 60 * 60 * 1_000);
    setTick((t) => t + 1);
  };

  const syncNative = async () => {
    const res = await eventLogBridge.list(dayAgo, 80);
    if (!res.ok) {
      setNativeNote(res.summary || "Native EventLog unavailable.");
      return;
    }
    const items = Array.isArray(res.items) ? res.items : [];
    setNativeNote(`Native Room DB: ${items.length} event(s) in last 24h.`);
    refresh();
  };

  const entries = useMemo(() => {
    void tick;
    return sharedEventLog.list({ category, query, limit: 80 });
  }, [category, query, tick]);

  const summary = useMemo(() => {
    void tick;
    return sharedEventLog.whatDidIMiss(dayAgo);
  }, [dayAgo, tick]);

  return (
    <div className="sp-sheet">
      <Group title="What did I miss? (last 24h)">
        <p className="sp-desc">{summary}</p>
        {nativeNote && <p className="sp-desc">{nativeNote}</p>}
        <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
          <input
            className="sp-input"
            style={{ flex: 1, minWidth: 140 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search events…"
            aria-label="Search event log"
          />
          <select
            className="sp-input"
            style={{ width: "auto" }}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter event category"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.charAt(0).toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
          <button type="button" className="sp-btn" onClick={refresh}>
            Refresh
          </button>
          <button type="button" className="sp-btn" onClick={syncNative}>
            Sync Room DB
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              className={`sp-btn ${armed ? "astra-btn--danger" : ""}`}
              onClick={() => {
                if (!armed) return setArmed(true);
                sharedEventLog.clear();
                setArmed(false);
                refresh();
              }}
              onBlur={() => setArmed(false)}
            >
              {armed ? "Tap again to clear" : "Clear"}
            </button>
          )}
        </div>
        {entries.length === 0 ? (
          <p className="sp-desc" style={{ marginTop: 8 }}>
            No matching events recorded. OTPs and API keys are redacted automatically.
          </p>
        ) : (
          <div className="astra-kv-list" style={{ marginTop: 8 }}>
            {entries.map((e) => (
              <div className="astra-kv-row astra-kv-row--stack" key={e.id}>
                <div className="astra-kv-top">
                  <span className="sp-label">{e.title}</span>
                  <span className="astra-chip">{e.category}</span>
                </div>
                <div className="sp-desc">{e.detail}</div>
                <div className="astra-eyebrow">
                  {new Date(e.ts).toLocaleString()} · {e.outcome}
                </div>
              </div>
            ))}
          </div>
        )}
      </Group>
    </div>
  );
}

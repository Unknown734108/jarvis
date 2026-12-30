/* AstraActivity.jsx — Dedicated human-readable Activity timeline ("What ASTRA actually did").
 * Merges real sharedEventLog (synced to Android Room DB), WaitingCard pending items,
 * real scheduled reminders, and mission entries — zero fabricated entries. */
import { useMemo, useState } from "react";
import WaitingCard from "../components/WaitingCard";
import { sharedEventLog } from "../brain/eventLog";
import { sharedMissionStore } from "../brain/missions";
import { sharedReminderStore } from "../brain/reminderStore";
import { eventLogBridge } from "../brain/platform/phase3Bridge";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "task", label: "Actions" },
  { id: "approval", label: "Approvals" },
  { id: "reminder", label: "Reminders" },
  { id: "mission", label: "Missions" },
  { id: "notification", label: "Alerts" },
  { id: "system", label: "System" },
];

function outcomeTone(outcome) {
  if (outcome === "succeeded" || outcome === "scheduled") return "as-pill--ok";
  if (outcome === "failed") return "as-pill--danger";
  if (outcome === "pending" || outcome === "awaiting_approval" || outcome === "saved") return "as-pill--warn";
  return "";
}

export default function AstraActivity({
  waitingItems = [],
  onOpenWaiting,
  onDataChanged,
  dataTick = 0,
  onNavigate,
}) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [clearArmed, setClearArmed] = useState(false);
  const [nativeNote, setNativeNote] = useState("");

  const [nowMs, setNowMs] = useState(() => Date.now());
  const dayAgo = nowMs - 24 * 60 * 60 * 1_000;

  const events = useMemo(() => {
    void dataTick;
    return sharedEventLog.list({ category: filter, query, limit: 120 });
  }, [filter, query, dataTick]);

  const summary = useMemo(() => {
    void dataTick;
    return sharedEventLog.whatDidIMiss(dayAgo);
  }, [dayAgo, dataTick]);

  const reminders = useMemo(() => {
    void dataTick;
    return sharedReminderStore.upcoming(nowMs, 5);
  }, [nowMs, dataTick]);

  const missions = useMemo(() => {
    void dataTick;
    return sharedMissionStore.list().slice(0, 5);
  }, [dataTick]);

  const refresh = () => {
    setNowMs(Date.now());
    onDataChanged?.();
  };

  const syncNativeDb = async () => {
    const res = await eventLogBridge.list(dayAgo, 100);
    if (!res.ok) {
      setNativeNote(res.code === "not_on_device" ? "In-app log active (Android Room DB only runs on phone)." : res.summary || "Native log unavailable.");
      return;
    }
    const count = Array.isArray(res.items) ? res.items.length : 0;
    setNativeNote(`Verified native Room DB: ${count} event(s) in last 24h.`);
    refresh();
  };

  return (
    <div className="as-page">
      <header className="as-top">
        <div>
          <h1 className="as-page-title">ACTIVITY</h1>
          <p className="as-page-sub">Real actions, approvals, reminders &amp; alerts</p>
        </div>
        <button type="button" className="as-btn" onClick={refresh}>
          Refresh
        </button>
      </header>

      <WaitingCard items={waitingItems} onOpenItem={onOpenWaiting} />

      <section className="as-card as-card--accent" aria-label="24-hour summary">
        <div className="as-card-head">
          <h2 className="as-card-title">Last 24 Hours</h2>
          <button type="button" className="as-link-btn" onClick={() => void syncNativeDb()}>
            Check Room DB
          </button>
        </div>
        <p className="as-row-desc" style={{ margin: 0 }}>{summary}</p>
        {nativeNote && <p className="as-row-meta" style={{ margin: "6px 0 0" }}>{nativeNote}</p>}
      </section>

      {(reminders.length > 0 || missions.length > 0) && (
        <section className="as-card" aria-label="Active items">
          <div className="as-card-head">
            <h2 className="as-card-title">Active Reminders &amp; Missions</h2>
            <button type="button" className="as-link-btn" onClick={() => onNavigate?.("tools", "reminders")}>
              Manage
            </button>
          </div>
          <div className="as-list">
            {reminders.map((r) => (
              <div className="as-row" key={r.id}>
                <div className="as-row-top">
                  <span className="as-row-title">{r.label}</span>
                  <span className={`as-pill ${outcomeTone(r.status)}`}>{r.status}</span>
                </div>
                <div className="as-row-meta">{new Date(r.triggerAtMs).toLocaleString()}</div>
              </div>
            ))}
            {missions.map((m) => (
              <div className="as-row" key={m.id}>
                <div className="as-row-top">
                  <span className="as-row-title">{m.goal}</span>
                  <span className={`as-pill ${outcomeTone(m.status)}`}>{m.status.replace("_", " ")}</span>
                </div>
                <div className="as-row-meta">
                  {m.steps.filter((s) => s.status === "completed").length}/{m.steps.length} steps
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="as-card" aria-label="Event timeline">
        <div className="as-card-head">
          <h2 className="as-card-title">Timeline</h2>
          {events.length > 0 && (
            <button
              type="button"
              className={`as-btn${clearArmed ? " as-btn--danger" : ""}`}
              onClick={() => {
                if (!clearArmed) return setClearArmed(true);
                sharedEventLog.clear();
                setClearArmed(false);
                onDataChanged?.();
              }}
              onBlur={() => setClearArmed(false)}
            >
              {clearArmed ? "Confirm clear" : "Clear log"}
            </button>
          )}
        </div>

        <input
          className="as-input"
          style={{ width: "100%", marginBottom: 10 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search activity…"
          aria-label="Search activity"
        />

        <div className="as-filters" role="tablist" aria-label="Filter activity">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              className={`as-filter${filter === f.id ? " is-active" : ""}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        {events.length === 0 ? (
          <div className="as-empty">
            No matching activity recorded yet. Real approvals, reminders, failures, and actions appear here automatically.
          </div>
        ) : (
          <div className="as-list" style={{ marginTop: 10 }}>
            {events.map((e) => (
              <article className="as-row" key={e.id}>
                <div className="as-row-top">
                  <span className="as-row-title">{e.title}</span>
                  <span className={`as-pill ${outcomeTone(e.outcome)}`}>{e.outcome}</span>
                </div>
                {e.detail && <div className="as-row-desc">{e.detail}</div>}
                <div className="as-row-top" style={{ marginTop: 2 }}>
                  <span className="as-row-meta">
                    {e.category} · {new Date(e.ts).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    className="as-link-btn"
                    style={{ color: "var(--astra-muted)", fontSize: 11 }}
                    onClick={() => {
                      sharedEventLog.delete(e.id);
                      onDataChanged?.();
                    }}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

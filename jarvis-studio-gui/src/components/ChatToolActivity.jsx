import { useId, useState } from "react";
import "./ChatToolActivity.css";

const STATUS_META = {
  running: { label: "Running" },
  succeeded: { label: "Done" },
  failed: { label: "Failed" },
  cancelled: { label: "Cancelled" },
  interrupted: { label: "Interrupted" },
};

function humanToolName(tool) {
  const clean = String(tool || "action").replace(/_/g, " ").trim();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Action";
}

function aggregateStatus(entries) {
  if (entries.some((e) => e.status === "running")) return "running";
  if (entries.some((e) => e.status === "failed")) return "failed";
  if (entries.some((e) => e.status === "interrupted")) return "interrupted";
  if (entries.some((e) => e.status === "cancelled")) return "cancelled";
  return "succeeded";
}

function summarizeCounts(entries) {
  const n = entries.length;
  const noun = n === 1 ? "action" : "actions";
  const running = entries.filter((e) => e.status === "running").length;
  const failed = entries.filter((e) => e.status === "failed").length;
  const interrupted = entries.filter((e) => e.status === "interrupted").length;
  const cancelled = entries.filter((e) => e.status === "cancelled").length;
  if (running) return `${running} running · ${n} ${noun}`;
  if (failed) return `${n} ${noun} · ${failed} failed`;
  if (interrupted) return `${n} ${noun} · ${interrupted} interrupted`;
  if (cancelled) return `${n} ${noun} · ${cancelled} cancelled`;
  return `${n} ${noun} · Done`;
}

/**
 * Expandable per-reply tool execution trace backed by genuine entries in
 * chatActivityStore.ts. Never fabricates outcomes or hides failures.
 */
export default function ChatToolActivity({ entries = [], defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const listId = useId();
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const overall = aggregateStatus(entries);
  const summary = summarizeCounts(entries);

  return (
    <div className="cta-wrap">
      <button
        type="button"
        className={`cta-toggle cta-toggle--${overall}`}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`cta-dot cta-dot--${overall}`} aria-hidden="true" />
        <span>{summary}</span>
        <span className={`cta-chev${open ? " is-open" : ""}`} aria-hidden="true">
          ▸
        </span>
      </button>

      {open && (
        <ul id={listId} className="cta-list" aria-label="Tool execution details">
          {entries.map((entry) => {
            const meta = STATUS_META[entry.status] || STATUS_META.failed;
            return (
              <li key={entry.id} className={`cta-item cta-item--${entry.status}`}>
                <div className="cta-item-hd">
                  <span className="cta-tool" title={entry.tool}>
                    {humanToolName(entry.tool)}
                  </span>
                  <span className={`cta-badge cta-badge--${entry.status}`}>{meta.label}</span>
                </div>
                {entry.detail && <div className="cta-detail">{entry.detail}</div>}
                {entry.summary && <div className="cta-summary">{entry.summary}</div>}
                {entry.error && (
                  <div className="cta-error" role="note">
                    {entry.error}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

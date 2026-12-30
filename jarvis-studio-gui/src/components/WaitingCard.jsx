import "./WaitingCard.css";

/**
 * Compact "Waiting for you" card surfacing genuine pending approvals, questions,
 * and interrupted/partial tasks that require user inspection.
 *
 * Strictly hides itself when empty. Never invents items and never promises
 * automatic resumption of unrecoverable tasks.
 */
export default function WaitingCard({ items = [], onOpenItem, compact = false }) {
  if (!Array.isArray(items) || items.length === 0) return null;

  return (
    <section
      className={`wc-card${compact ? " wc-card--compact" : ""}`}
      aria-label="Waiting for you"
      role="status"
    >
      <div className="wc-hd">
        <span className="wc-title">
          <span className="wc-dot" aria-hidden="true" />
          Waiting for you
        </span>
        <span className="wc-count">{items.length}</span>
      </div>
      <ul className="wc-list">
        {items.map((item) => {
          const isTask = item.target === "tasks";
          return (
            <li key={item.id} className="wc-row">
              <div className="wc-body">
                <div className="wc-item-top">
                  <span className={`wc-badge wc-badge--${item.kind}`}>{item.badge}</span>
                  <span className="wc-item-title">{item.title}</span>
                </div>
                {item.detail && <div className="wc-item-detail">{item.detail}</div>}
              </div>
              {onOpenItem && (
                <button
                  type="button"
                  className={`wc-btn${isTask ? " wc-btn--muted" : ""}`}
                  onClick={() => onOpenItem(item)}
                >
                  {item.actionLabel || "Inspect"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

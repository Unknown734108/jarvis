/* ProactivePanel.jsx — Track 8 UI for src/brain/proactive.ts. */
import { useState } from "react";
import { Group, Toggle } from "../Sheet";
import { loadProactiveConfig, saveProactiveConfig } from "../../brain/proactive";

export default function ProactivePanel() {
  const [cfg, setCfg] = useState(() => loadProactiveConfig());
  const [saved, setSaved] = useState("");

  const update = (patch) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    saveProactiveConfig(next);
    setSaved("Proactive settings saved.");
  };

  return (
    <div className="sp-sheet">
      <Group title="Proactive suggestions & quiet hours">
        <Toggle
          checked={cfg.enabled}
          onChange={(enabled) => update({ enabled })}
          title="Enable proactive nudges"
          desc="Surfaces only high-relevance suggestions with an explanation of why ASTRA interrupted you."
        />
        <div className="astra-row-actions" style={{ gap: 10 }}>
          <label className="sp-field" style={{ flex: 1 }}>
            <span className="sp-label">Quiet start</span>
            <input
              type="time"
              className="sp-input"
              value={cfg.quietStart}
              onChange={(e) => update({ quietStart: e.target.value })}
            />
          </label>
          <label className="sp-field" style={{ flex: 1 }}>
            <span className="sp-label">Quiet end</span>
            <input
              type="time"
              className="sp-input"
              value={cfg.quietEnd}
              onChange={(e) => update({ quietEnd: e.target.value })}
            />
          </label>
        </div>
        <div className="sp-field">
          <div className="sp-key-hd">
            <span className="sp-label">Minimum relevance</span>
            <span className="astra-chip astra-chip--pink">{cfg.minRelevance.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.3"
            max="0.95"
            step="0.05"
            value={cfg.minRelevance}
            onChange={(e) => update({ minRelevance: Number(e.target.value) })}
            aria-label="Minimum relevance threshold"
          />
          <p className="sp-desc">
            Cooldown between non-urgent nudges: {Math.round(cfg.cooldownMs / 60_000)} min.
          </p>
        </div>
        {cfg.mutedTopics.length > 0 && (
          <div className="sp-field">
            <span className="sp-label">Muted topics</span>
            <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {cfg.mutedTopics.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="sp-btn"
                  onClick={() => update({ mutedTopics: cfg.mutedTopics.filter((x) => x !== t) })}
                >
                  {t} ×
                </button>
              ))}
            </div>
          </div>
        )}
        {saved && <p className="sp-desc">{saved}</p>}
      </Group>
    </div>
  );
}

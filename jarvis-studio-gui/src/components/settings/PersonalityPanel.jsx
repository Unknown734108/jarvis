/* PersonalityPanel.jsx — Real UI for src/brain/personality.ts.
 * Saves to cfg.personality (already read by brain/index.ts buildPersonalityPrompt).
 */
import { Group, Field } from "../Sheet";
import { buildPersonalityPrompt, DEFAULT_PERSONALITY } from "../../brain/personality";

const MODES = [
  { id: "witty", label: "Witty", desc: "Sharp, calm, capable, light dry humour." },
  { id: "professional", label: "Professional", desc: "Composed, crisp, no jokes." },
  { id: "concise", label: "Concise", desc: "Ultra-brief, voice-first one-liners." },
  { id: "companion", label: "Companion", desc: "Warm, supportive, conversational." },
];

export default function PersonalityPanel({ value, onChange }) {
  const cfg = {
    identity: value?.identity === "JARVIS" ? "JARVIS" : "ASTRA",
    mode: MODES.some((m) => m.id === value?.mode) ? value.mode : DEFAULT_PERSONALITY.mode,
    honorific: typeof value?.honorific === "string" ? value.honorific : "",
    sarcasmLevel: typeof value?.sarcasmLevel === "number" ? value.sarcasmLevel : 25,
    urgencyAware: value?.urgencyAware !== false,
  };

  const patch = (next) => onChange({ ...cfg, ...next });

  return (
    <div className="sp-sheet">
      <Group title="Tone & Mode">
        <div className="astra-mode-grid" role="radiogroup" aria-label="Personality mode">
          {MODES.map((m) => {
            const active = cfg.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`astra-mode-card${active ? " is-active" : ""}`}
                onClick={() => patch({ mode: m.id })}
              >
                <span className="astra-mode-title">{m.label}</span>
                <span className="astra-mode-desc">{m.desc}</span>
              </button>
            );
          })}
        </div>
        <Field label={`Wit / sarcasm intensity (${cfg.sarcasmLevel}%)`} hint="Automatically forced to 0% in Professional mode or during urgent/error turns.">
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={cfg.sarcasmLevel}
            disabled={cfg.mode === "professional"}
            onChange={(e) => patch({ sarcasmLevel: Number(e.target.value) })}
            aria-label="Wit or sarcasm intensity"
          />
        </Field>
        <Field label="Urgency-aware tone" hint="Drops humour immediately for safety warnings, failures, or urgent queries.">
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.urgencyAware}
              onChange={(e) => patch({ urgencyAware: e.target.checked })}
            />
            <span className="sp-desc">Suppress humour on urgent or error turns</span>
          </label>
        </Field>
      </Group>

      <Group title="Identity">
        <Field label="Assistant identity" hint="ASTRA is primary. Legacy JARVIS stays optional.">
          <select
            className="sp-input"
            aria-label="Assistant identity"
            value={cfg.identity}
            onChange={(e) => patch({ identity: e.target.value === "JARVIS" ? "JARVIS" : "ASTRA" })}
          >
            <option value="ASTRA">ASTRA (primary)</option>
            <option value="JARVIS">JARVIS (legacy)</option>
          </select>
        </Field>
        <Field
          label="How ASTRA addresses you"
          hint="Optional (for example, your first name). Used sparingly."
        >
          <input
            className="sp-input"
            type="text"
            maxLength={32}
            value={cfg.honorific}
            onChange={(e) => patch({ honorific: e.target.value })}
            placeholder="Optional name or title"
            aria-label="How ASTRA addresses you"
          />
        </Field>
      </Group>

      <Group title="Active system prompt preview">
        <pre className="astra-code-preview" aria-label="Active personality prompt preview">
          {buildPersonalityPrompt(cfg)}
        </pre>
      </Group>
    </div>
  );
}

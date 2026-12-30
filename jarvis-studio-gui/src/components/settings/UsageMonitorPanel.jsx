/* UsageMonitorPanel.jsx — Real UI for src/brain/usageTracker.ts (sharedUsageTracker).
 * Reads real daily request counts, estimated tokens, and ElevenLabs TTS characters
 * recorded by gemini.ts, openaiCompat.ts, and elevenlabs.ts. Lets user edit limits.
 */
import { useState } from "react";
import { Field, Group } from "../Sheet";
import { sharedUsageTracker } from "../../brain/usageTracker";

const KNOWN_PROVIDERS = ["gemini", "groq", "elevenlabs"];

export default function UsageMonitorPanel({ limits, onChangeLimits }) {
  const [snap, setSnap] = useState(() => sharedUsageTracker.snapshot());
  const [armedReset, setArmedReset] = useState(false);

  const today = new Date().toISOString().slice(0, 10);
  const keys = Array.from(new Set([...KNOWN_PROVIDERS, ...Object.keys(snap)]));
  const rows = keys.map((provider) => {
    const raw = snap[provider];
    const row =
      raw && raw.date === today
        ? raw
        : {
            date: today,
            requests: 0,
            estimatedInputTokens: 0,
            estimatedOutputTokens: 0,
            ttsCharacters: 0,
          };
    return { provider, ...row };
  });

  const elLimit = limits?.elevenlabs?.dailyTtsCharacters ?? 0;
  const geminiReqLimit = limits?.gemini?.dailyRequests ?? 0;
  const groqReqLimit = limits?.groq?.dailyRequests ?? 0;

  const setCap = (provider, field, rawVal) => {
    const n = Math.max(0, Math.round(Number(rawVal) || 0));
    onChangeLimits({
      ...(limits || {}),
      [provider]: {
        ...(limits?.[provider] || {}),
        [field]: n,
      },
    });
  };

  const resetStats = () => {
    if (!armedReset) return setArmedReset(true);
    sharedUsageTracker.reset();
    setSnap(sharedUsageTracker.snapshot());
    setArmedReset(false);
  };

  return (
    <div className="sp-sheet">
      <Group title={`Today’s tracked usage (${today})`}>
        <p className="sp-desc">
          Token counts are local estimates (~4 chars/token) when a provider does not return exact
          billing totals. Dollar billing is never fabricated.
        </p>
        <div className="astra-kv-list">
          {rows.map((r) => (
            <div className="astra-kv-row" key={r.provider}>
              <div>
                <div className="sp-label" style={{ textTransform: "capitalize" }}>
                  {r.provider}
                </div>
                <div className="sp-desc">
                  {r.provider === "elevenlabs"
                    ? `${r.ttsCharacters.toLocaleString()} TTS chars`
                    : `~${(r.estimatedInputTokens + r.estimatedOutputTokens).toLocaleString()} est. tokens (${r.estimatedInputTokens.toLocaleString()} in / ${r.estimatedOutputTokens.toLocaleString()} out)`}
                </div>
              </div>
              <span className={`astra-chip ${r.requests > 0 ? "astra-chip--pink" : ""}`}>
                {r.requests} req
              </span>
            </div>
          ))}
        </div>
        <div className="astra-row-actions">
          <button
            type="button"
            className="sp-btn"
            onClick={() => setSnap(sharedUsageTracker.snapshot())}
          >
            Refresh
          </button>
          <button
            type="button"
            className={`sp-btn ${armedReset ? "astra-btn--danger" : ""}`}
            onClick={resetStats}
            onBlur={() => setArmedReset(false)}
          >
            {armedReset ? "Tap again to reset" : "Reset counters"}
          </button>
        </div>
      </Group>

      <Group title="Daily safety caps (0 = unlimited)">
        <Field label="Gemini daily requests">
          <input
            className="sp-input"
            type="number"
            min="0"
            value={geminiReqLimit}
            onChange={(e) => setCap("gemini", "dailyRequests", e.target.value)}
            aria-label="Gemini daily request limit"
          />
        </Field>
        <Field label="Groq daily requests">
          <input
            className="sp-input"
            type="number"
            min="0"
            value={groqReqLimit}
            onChange={(e) => setCap("groq", "dailyRequests", e.target.value)}
            aria-label="Groq daily request limit"
          />
        </Field>
        <Field label="ElevenLabs daily TTS characters">
          <input
            className="sp-input"
            type="number"
            min="0"
            value={elLimit}
            onChange={(e) => setCap("elevenlabs", "dailyTtsCharacters", e.target.value)}
            aria-label="ElevenLabs daily TTS character limit"
          />
        </Field>
      </Group>
    </div>
  );
}

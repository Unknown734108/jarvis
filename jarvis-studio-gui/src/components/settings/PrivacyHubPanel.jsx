/* PrivacyHubPanel.jsx — Track 11 Privacy, Emergency Mode & Offline Connectivity.
 * Shows honest offline/degraded status, Emergency Privacy Mode switch, and
 * transparent permission summary without claiming unverified grants.
 */
import { useState } from "react";
import { Group, Toggle, Warn } from "../Sheet";
import { isPrivacyModeActive, setPrivacyMode } from "../../brain/safety";
import { computeOfflineStatus } from "../../brain/offlineStatus";

export default function PrivacyHubPanel({
  offlineOnly = false,
  onToggleOfflineOnly,
  languageMode = "auto",
  onChangeLanguageMode,
}) {
  const [privacyOn, setPrivacyOn] = useState(() => isPrivacyModeActive());
  const status = computeOfflineStatus({ offlineOnly });

  const togglePrivacy = (next) => {
    setPrivacyMode(next);
    setPrivacyOn(next);
  };

  return (
    <div className="sp-sheet">
      <Group title="Emergency Privacy Mode">
        {privacyOn && (
          <Warn>
            <strong>Privacy Mode is ON.</strong> Continuous listening, background camera gestures,
            screen capture, and cloud sends should remain paused until you turn it off.
          </Warn>
        )}
        <Toggle
          checked={privacyOn}
          onChange={togglePrivacy}
          title="Emergency Privacy Mode"
          desc="Immediately records a privacy lock state and pauses sensor-driven features. All actions remain logged locally with secrets redacted."
        />
      </Group>

      <Group title="Offline & provider health">
        <div className="astra-kv-row astra-kv-row--stack">
          <div className="astra-kv-top">
            <span className="sp-label">Connectivity</span>
            <span
              className={`astra-chip ${
                status.state === "online"
                  ? "astra-chip--ok"
                  : status.state === "degraded"
                    ? "astra-chip--warn"
                    : "astra-chip--danger"
              }`}
            >
              {status.state.toUpperCase()}
            </span>
          </div>
          <p className="sp-desc">{status.summary}</p>
        </div>
        {onToggleOfflineOnly && (
          <Toggle
            checked={offlineOnly}
            onChange={onToggleOfflineOnly}
            title="Offline-only mode"
            desc="Keep commands strictly on-device (time, math, device toggles, app launch, saved memory). No cloud API calls."
          />
        )}
        <p className="sp-desc" style={{ marginTop: 6 }}>
          Available offline: {status.localCapabilities.join(", ")}.
        </p>
      </Group>

      {onChangeLanguageMode && (
        <Group title="Speech & reply language">
          <div className="sp-field">
            <select
              className="sp-input"
              value={languageMode}
              onChange={(e) => onChangeLanguageMode(e.target.value)}
              aria-label="Speech and reply language"
            >
              <option value="auto">Auto — English, Hindi &amp; Hinglish</option>
              <option value="en">English</option>
              <option value="hinglish">Hinglish (Roman Hindi + English)</option>
              <option value="hi">Hindi (Devanagari)</option>
            </select>
            <p className="sp-desc">
              Controls Whisper STT language hinting, local command matching, and response style.
            </p>
          </div>
        </Group>
      )}

      <Group title="Android permission boundaries">
        <p className="sp-desc">
          ASTRA never silently captures your screen, records secretly, or bypasses lock screens.
          Screen capture uses Android 16 single-shot MediaProjection consent; password fields are
          masked from Accessibility reads; sensitive outbound actions require explicit approval.
        </p>
      </Group>
    </div>
  );
}

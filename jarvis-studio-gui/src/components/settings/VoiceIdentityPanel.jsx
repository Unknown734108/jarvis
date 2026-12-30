/* VoiceIdentityPanel.jsx — Track 3 UI for src/brain/voiceAuth.ts.
 * Honestly discloses that CAM++ ONNX weights are NOT bundled yet pending
 * VoxCeleb (CC BY-SA 4.0) redistribution approval, while exposing real policy,
 * threshold, fallback, and guest-scope controls.
 */
import { useState } from "react";
import { Group, Toggle, Warn } from "../Sheet";
import {
  DEFAULT_VOICE_AUTH_SETTINGS,
  OWNER_GREETING,
  UNKNOWN_GREETING,
  VOICE_AUTH_MODEL_INFO,
  createVoiceChallenge,
  loadVoiceAuthSettings,
  saveVoiceAuthSettings,
} from "../../brain/voiceAuth";
import { voiceAuthBridge } from "../../brain/platform/phase3Bridge";

export default function VoiceIdentityPanel() {
  const [settings, setSettings] = useState(() => loadVoiceAuthSettings());
  const [challenge, setChallenge] = useState(null);
  const [notice, setNotice] = useState("");
  const [nativeStatus, setNativeStatus] = useState(null);

  const checkNative = async () => {
    const res = await voiceAuthBridge.status();
    setNativeStatus(res);
    setNotice(res.summary || "Checked native voice identity status.");
  };

  const resetNativeProfiles = async () => {
    const res = await voiceAuthBridge.resetProfiles();
    setNotice(res.summary || "Cleared native Keystore voice profiles.");
    if (res.ok) checkNative();
  };

  const update = (patch) => {
    const next = { ...settings, ...patch, requireDeviceAuthForHighRisk: true };
    setSettings(next);
    saveVoiceAuthSettings(next);
    setNotice("Voice identity preferences saved locally.");
  };

  const resetPolicy = () => {
    setSettings(DEFAULT_VOICE_AUTH_SETTINGS);
    saveVoiceAuthSettings(DEFAULT_VOICE_AUTH_SETTINGS);
    setChallenge(null);
    setNotice("Voice identity policy reset to defaults.");
  };

  return (
    <div className="sp-sheet">
      <Group title="Model status">
        <Warn>
          <strong>On-device model not bundled yet.</strong> Candidate checkpoint{" "}
          <code>{VOICE_AUTH_MODEL_INFO.filename}</code> (
          {(VOICE_AUTH_MODEL_INFO.sizeBytes / (1024 * 1024)).toFixed(1)} MiB,{" "}
          {VOICE_AUTH_MODEL_INFO.embeddingDim}-dim embedding) uses Apache-2.0 code trained on
          VoxCeleb (CC BY-SA 4.0). {VOICE_AUTH_MODEL_INFO.reasonNotBundled}
        </Warn>
        <div className="astra-row-actions" style={{ marginTop: 8 }}>
          <button type="button" className="sp-btn" onClick={checkNative}>
            Check native Keystore status
          </button>
          <button type="button" className="sp-btn" onClick={resetNativeProfiles}>
            Clear Keystore profiles
          </button>
        </div>
        {nativeStatus && (
          <p className="sp-desc" style={{ marginTop: 6 }}>
            Model loaded: {String(Boolean(nativeStatus.modelLoaded))} · Keystore ready:{" "}
            {String(Boolean(nativeStatus.keystoreReady))} · Enrolled:{" "}
            {nativeStatus.enrolledCount ?? 0}
          </p>
        )}
        <p className="sp-desc" style={{ marginTop: 8 }}>
          ASTRA&apos;s Keystore AES-256-GCM embedding store, 80-bin Kaldi log-mel extractor,
          SHA-256-pinned ONNX loader, rate limiter, and role policies are implemented and ready.
          Raw voice recordings are never uploaded or stored.
        </p>
      </Group>

      <Group title="Owner verification policy">
        <Toggle
          checked={settings.enabled}
          onChange={(enabled) => update({ enabled })}
          title="Require owner voice check when model is installed"
          desc="Enables owner / guest / unknown classification after wake-word detection. Inactive until a verified ONNX model is loaded."
        />
        <Toggle
          checked={settings.challengeResponseEnabled}
          onChange={(challengeResponseEnabled) => update({ challengeResponseEnabled })}
          title="Anti-replay challenge phrases"
          desc="Rotate a short random phrase during sensitive re-verification. Note: voice biometrics are not replay-proof against cloned speech."
        />
        <Toggle
          checked={settings.fallbackEnabled}
          onChange={(fallbackEnabled) => update({ fallbackEnabled })}
          title="Allow device PIN / biometric fallback"
          desc="Prevents lockout if voice recognition fails due to noise, illness, or microphone changes."
        />
        <div className="sp-field">
          <div className="sp-key-hd">
            <span className="sp-label">Owner similarity threshold</span>
            <span className="astra-chip astra-chip--cyan">{settings.ownerThreshold.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min="0.50"
            max="0.92"
            step="0.01"
            value={settings.ownerThreshold}
            onChange={(e) => update({ ownerThreshold: Number(e.target.value) })}
            aria-label="Owner similarity threshold"
          />
          <p className="sp-desc">
            Higher values reduce false accepts (stricter security) but may reject you in loud
            rooms. Default: 0.72.
          </p>
        </div>
        <div className="sp-field">
          <p className="sp-desc">
            Owner greeting: <em>&ldquo;{OWNER_GREETING}&rdquo;</em>
          </p>
          <p className="sp-desc">
            Unknown speaker response: <em>&ldquo;{UNKNOWN_GREETING}&rdquo;</em>
          </p>
          <p className="sp-desc">
            <strong>Security invariant:</strong> Voice identity alone never authorizes payments,
            password changes, secret exports, or account deletions — Android device auth is always
            required.
          </p>
        </div>
        <div className="astra-row-actions">
          <button
            type="button"
            className="sp-btn"
            onClick={() => setChallenge(createVoiceChallenge())}
          >
            Preview challenge phrase
          </button>
          <button type="button" className="sp-btn" onClick={resetPolicy}>
            Reset defaults
          </button>
        </div>
        {challenge && (
          <p className="sp-desc" style={{ marginTop: 8 }}>
            {challenge.phrase} (expires in 20s · nonce <code>{challenge.nonce}</code>)
          </p>
        )}
        {notice && <p className="sp-desc">{notice}</p>}
      </Group>
    </div>
  );
}

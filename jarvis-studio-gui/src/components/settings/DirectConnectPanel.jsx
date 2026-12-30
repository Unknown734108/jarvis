/* DirectConnectPanel.jsx — Phase 4 Direct Connect & Autonomous AI Telephony UI.
 * Preserves honest same-device cellular call awareness AND adds the four
 * Phase 4 telephony sections: Dashboard, Calling Preferences, Call History
 * (+ live non-fabricated Briefing preview), and Emergency STOP controls.
 *
 * Security invariant: ZERO Exotel/Plivo/Twilio provider keys ever enter this UI.
 */
import { useCallback, useEffect, useState } from "react";
import { Group, Toggle, Warn } from "../Sheet";
import Icon from "../Icon";
import { androidPlatform } from "../../brain/platform";
import { proactiveBgBridge } from "../../brain/platform/phase3Bridge";
import { formatCallSummary, missingDirectConnectPermissions } from "../../brain/directConnect";
import { sharedTelephonyClient } from "../../brain/telephony/client";
import { buildPersonalBriefing } from "../../brain/telephony/briefing";
import { sharedInternetCallingClient } from "../../brain/internetCalling";

export default function DirectConnectPanel() {
  const [loading, setLoading] = useState(true);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const [prefs, setPrefs] = useState(() => sharedTelephonyClient.getPrefs());
  const [history, setHistory] = useState(() => sharedTelephonyClient.listHistory());
  const [backendHealth, setBackendHealth] = useState(null);
  const [bgStatus, setBgStatus] = useState(null);
  const [briefingPreview, setBriefingPreview] = useState("");

  const fetchStatus = useCallback(async () => {
    const fn = androidPlatform?.direct?.callAction;
    if (!fn) {
      return {
        snapshot: null,
        error: "Same-device cellular bridge is only available on Android.",
      };
    }
    const res = await fn("status");
    if (!res?.ok) {
      return {
        snapshot: res?.data || null,
        error: res?.summary || "Could not read call state on this device.",
      };
    }
    return { snapshot: res.data || null, error: "" };
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [dev, health, bg] = await Promise.all([
        fetchStatus(),
        sharedTelephonyClient.checkHealth(),
        proactiveBgBridge.status(),
      ]);
      setSnapshot(dev.snapshot);
      setError(dev.error);
      setBackendHealth(health);
      setBgStatus(bg);
      setHistory(sharedTelephonyClient.listHistory());
    } catch (e) {
      setError(e?.message || "Failed to refresh Direct Connect.");
    } finally {
      setLoading(false);
    }
  }, [fetchStatus]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchStatus(),
      sharedTelephonyClient.checkHealth(),
      proactiveBgBridge.status(),
    ])
      .then(([dev, health, bg]) => {
        if (!active) return;
        setSnapshot(dev.snapshot);
        setError(dev.error);
        setBackendHealth(health);
        setBgStatus(bg);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchStatus]);

  const updatePrefs = (patch) => {
    const next = sharedTelephonyClient.savePrefs(patch);
    setPrefs(next);
    return next;
  };

  const syncBackgroundScheduler = async () => {
    setBusy(true);
    try {
      const [sh, sm] = (prefs.quietStartHhMm || "22:00").split(":").map(Number);
      const [eh, em] = (prefs.quietEndHhMm || "07:30").split(":").map(Number);
      const res = await proactiveBgBridge.syncConfig({
        enabled: true,
        privacyMode: false,
        autonomousCallingOptIn: prefs.autonomousOptIn && prefs.outboundEnabled,
        minCallSeverity: prefs.minAutonomousSeverity,
        quietStartMinutes: (sh || 0) * 60 + (sm || 0),
        quietEndMinutes: (eh || 0) * 60 + (em || 0),
        cooldownMs: prefs.cooldownMs,
        maxCallsPerHour: prefs.maxCallsPerHour,
        maxCallsPerDay: prefs.maxCallsPerDay,
        mutedTopics: [],
      });
      setNote(res.summary || "Synced background scheduler policy.");
      setBgStatus(await proactiveBgBridge.status());
    } finally {
      setBusy(false);
    }
  };

  const requestPerms = async () => {
    const fn = androidPlatform?.direct?.callAction;
    if (!fn) return;
    setBusy(true);
    setNote("");
    try {
      const res = await fn("request_permissions");
      setNote(res?.summary || "Permission prompt completed.");
      await refreshAll();
    } finally {
      setBusy(false);
    }
  };

  const previewBriefing = () => {
    const b = buildPersonalBriefing({ language: prefs.language });
    setBriefingPreview(b.spokenText);
  };

  const triggerEmergencyStop = async () => {
    setBusy(true);
    try {
      sharedInternetCallingClient.emergencyStop();
      const res = await sharedTelephonyClient.emergencyStop("");
      setPrefs(sharedTelephonyClient.getPrefs());
      setHistory(sharedTelephonyClient.listHistory());
      setNote(`Emergency STOP: ${res.reason} Internet calling halted.`);
      await proactiveBgBridge.syncConfig({ enabled: false, privacyMode: true, autonomousCallingOptIn: false });
    } finally {
      setBusy(false);
    }
  };

  const revokeConfig = () => {
    sharedInternetCallingClient.saveConfig({ backendUrl: "", deviceToken: "", allowInternetCalls: false });
    const next = sharedTelephonyClient.savePrefs({
      backendUrl: "",
      registeredNumberMasked: "",
      outboundEnabled: false,
      autonomousOptIn: false,
      scheduledBriefingEnabled: false,
    });
    setPrefs(next);
    sharedTelephonyClient.clearHistory();
    setHistory([]);
    setNote("Direct Connect calling configuration revoked locally.");
  };

  const [icallCfg, setIcallCfg] = useState(() => sharedInternetCallingClient.getConfig());
  const [icallHealth, setIcallHealth] = useState(null);
  const checkInternetCalling = async () => {
    setBusy(true);
    try {
      setIcallHealth(await sharedInternetCallingClient.checkHealth());
    } finally {
      setBusy(false);
    }
  };
  const updateIcall = (patch) => {
    setIcallCfg(sharedInternetCallingClient.saveConfig(patch));
  };

  const caps = snapshot?.capabilities;
  const missing = missingDirectConnectPermissions(caps);
  const capRows = [
    ["Detect incoming / active call state", caps?.canDetectState],
    ["Read caller number", caps?.canReadCallerNumber],
    ["Resolve caller name from contacts", caps?.canResolveContacts],
    ["Answer / reject when permitted", caps?.canAnswerOrReject],
    ["Place direct call", caps?.canPlaceDirectCall],
    ["Default dialer role", caps?.isDefaultDialer],
    ["Private call audio recording", false, "Not supported by Android / ASTRA privacy rules"],
  ];

  return (
    <div className="sp-sheet">
      <Group title="Primary · Internet-Only AI Calling (LiveKit + FCM)">
        <p className="sp-desc">
          Works over Wi-Fi or mobile data — no SIM card, cellular voice signal, or Exotel required.
          Call screen uses standard Android telephone UI (no Blip character during calls).
        </p>
        <div className="sp-field">
          <label className="sp-label" htmlFor="astra-icall-url">
            Internet calling backend URL
          </label>
          <input
            id="astra-icall-url"
            className="sp-input sp-mono"
            type="url"
            value={icallCfg.backendUrl}
            onChange={(e) => updateIcall({ backendUrl: e.target.value })}
            placeholder="https://your-livekit-orchestrator.example"
          />
        </div>
        <Toggle
          label="Allow incoming ASTRA internet calls"
          hint="Permits high-priority FCM push delivery and standard CallStyle ring notifications."
          checked={icallCfg.allowInternetCalls}
          onChange={(v) => updateIcall({ allowInternetCalls: v })}
        />
        <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
          <button type="button" className="sp-btn" onClick={checkInternetCalling} disabled={busy}>
            Check LiveKit &amp; FCM Status
          </button>
        </div>
        {icallHealth && (
          <p className="sp-desc">
            {icallHealth.reachable
              ? `Online · LiveKit: ${icallHealth.livekitConfigured ? "ready" : "unconfigured"} · FCM: ${icallHealth.fcmConfigured ? "ready" : "unconfigured"}`
              : `Offline / unconfigured: ${icallHealth.error || "unreachable"}`}
          </p>
        )}
      </Group>

      <Group title="Optional · Exotel PSTN Calling (India-first)">
        <div className="astra-stat-banner">
          <div className="astra-stat-main">
            <span className="astra-eyebrow">Direct Connect · Exotel (Optional SIM/PSTN)</span>
            <strong>
              {loading
                ? "Checking device & backend…"
                : backendHealth?.reachable
                  ? backendHealth.providerConfigured
                    ? "Backend online · Exotel ready"
                    : "Backend online · Provider awaiting credentials"
                  : "Backend not configured / offline"}
            </strong>
            <p className="sp-desc">
              Registered number: <code>{prefs.registeredNumberMasked || "Not configured"}</code>
            </p>
            <p className="sp-desc">
              Device call state: {snapshot ? formatCallSummary(snapshot) : "Unavailable"}
            </p>
            {backendHealth?.missingConfig?.length > 0 && (
              <p className="astra-muted-note">
                Missing server config: <code>{backendHealth.missingConfig.join(", ")}</code>
              </p>
            )}
            {note && <p className="sp-desc">{note}</p>}
            {error && <p className="astra-muted-note">{error}</p>}
          </div>
          <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
            <button type="button" className="sp-btn" onClick={refreshAll} disabled={loading || busy}>
              Refresh
            </button>
            <button type="button" className="sp-btn" onClick={syncBackgroundScheduler} disabled={busy}>
              Sync Background Policy
            </button>
            {missing.length > 0 && androidPlatform?.direct?.callAction && (
              <button type="button" className="sp-btn sp-btn--primary" onClick={requestPerms} disabled={busy}>
                Grant permissions
              </button>
            )}
          </div>
        </div>
        <div className="sp-field" style={{ marginTop: 8 }}>
          <label className="sp-label" htmlFor="astra-tel-url">
            Authenticated backend URL (no carrier keys stored on phone)
          </label>
          <input
            id="astra-tel-url"
            className="sp-input sp-mono"
            type="url"
            value={prefs.backendUrl}
            onChange={(e) => updatePrefs({ backendUrl: e.target.value })}
            placeholder="https://your-india-backend.example"
          />
        </div>
        <div className="sp-field">
          <label className="sp-label" htmlFor="astra-tel-masked">
            Masked registered phone label
          </label>
          <input
            id="astra-tel-masked"
            className="sp-input"
            type="text"
            value={prefs.registeredNumberMasked}
            onChange={(e) => updatePrefs({ registeredNumberMasked: e.target.value })}
            placeholder="+91 •••••• 3210"
          />
        </div>
        {bgStatus && (
          <p className="sp-desc">
            Persistent scheduler: <code>{bgStatus.schedulerType || bgStatus.code || "unavailable"}</code>
            {bgStatus.exactTimingGuaranteed === false ? " · Exact timing not guaranteed under Doze/One UI 8." : ""}
          </p>
        )}
      </Group>

      <Group title="B. Calling Preferences">
        <Toggle
          label="Enable outbound AI calling"
          hint="Master switch for calls initiated via your authenticated backend."
          checked={prefs.outboundEnabled}
          onChange={(v) => updatePrefs({ outboundEnabled: v })}
        />
        <Toggle
          label="Autonomous proactive calling (opt-in)"
          hint="Allows ASTRA to queue a call when a CRITICAL/HIGH event meets your policy limits."
          checked={prefs.autonomousOptIn}
          onChange={(v) => updatePrefs({ autonomousOptIn: v })}
        />
        <Toggle
          label="Scheduled daily briefing calls"
          hint={`Daily non-fabricated summary at ${prefs.briefingTimeHhMm} using real missions/events/reminders.`}
          checked={prefs.scheduledBriefingEnabled}
          onChange={(v) => updatePrefs({ scheduledBriefingEnabled: v })}
        />
        <Toggle
          label="Consent-based call recording"
          hint="Strictly off by default (Exotel Record=false)."
          checked={prefs.recordingConsent}
          onChange={(v) => updatePrefs({ recordingConsent: v })}
        />
        <div className="sp-field">
          <label className="sp-label" htmlFor="astra-tel-sev">
            Minimum autonomous call severity
          </label>
          <select
            id="astra-tel-sev"
            className="sp-input"
            value={prefs.minAutonomousSeverity}
            onChange={(e) => updatePrefs({ minAutonomousSeverity: e.target.value === "HIGH" ? "HIGH" : "CRITICAL" })}
          >
            <option value="CRITICAL">CRITICAL only (recommended)</option>
            <option value="HIGH">HIGH and CRITICAL</option>
          </select>
        </div>
        <div className="sp-field">
          <label className="sp-label" htmlFor="astra-tel-lang">
            Briefing &amp; call language
          </label>
          <select
            id="astra-tel-lang"
            className="sp-input"
            value={prefs.language}
            onChange={(e) => updatePrefs({ language: e.target.value })}
          >
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi (हिन्दी)</option>
          </select>
        </div>
        <p className="sp-desc">
          Limits: max <strong>{prefs.maxCallsPerHour}/hr</strong>, <strong>{prefs.maxCallsPerDay}/day</strong>,
          {" "}max retries <strong>{prefs.maxRetries}</strong>, quiet hours <strong>{prefs.quietStartHhMm}–{prefs.quietEndHhMm}</strong>.
        </p>
      </Group>

      <Group title="C. Call History & Live Briefing Preview">
        <div className="astra-row-actions" style={{ marginBottom: 8 }}>
          <button type="button" className="sp-btn" onClick={previewBriefing}>
            Preview Personal Briefing
          </button>
        </div>
        {briefingPreview && (
          <pre className="astra-code-preview" style={{ whiteSpace: "pre-wrap", marginBottom: 8 }}>
            {briefingPreview}
          </pre>
        )}
        {!history.length ? (
          <p className="sp-desc">
            <Icon name="phoneCall" size={14} /> No AI telephony calls recorded yet.
          </p>
        ) : (
          <div className="astra-kv-list">
            {history.slice(0, 15).map((c) => (
              <div className="astra-kv-row" key={c.id}>
                <div>
                  <div className="sp-label">{c.purpose || c.triggerSource}</div>
                  <div className="sp-desc">
                    {c.autonomous ? "Autonomous" : "User"} · {c.importance} · {new Date(c.createdAt).toLocaleString()}
                    {c.durationSec > 0 ? ` · ${c.durationSec}s` : ""}
                    {c.failureReason ? ` · ${c.failureReason}` : ""}
                  </div>
                </div>
                <span className="astra-chip astra-chip--cyan">{c.state}</span>
              </div>
            ))}
          </div>
        )}
      </Group>

      <Group title="D. Emergency Controls">
        <p className="sp-desc">
          Works independently of the AI model. Immediately disables outbound &amp; autonomous calling
          and cancels pending calls locally and on the backend.
        </p>
        <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
          <button type="button" className="sp-btn sp-btn--primary" onClick={triggerEmergencyStop} disabled={busy}>
            STOP All Calls &amp; Disable Autonomous
          </button>
          <button type="button" className="sp-btn" onClick={revokeConfig} disabled={busy}>
            Revoke Calling Config
          </button>
        </div>
        <Warn>
          Voice identity authentication remains BLOCKED by speaker-model licensing. Never rely on
          voice alone for high-impact actions; use Android BiometricPrompt or device PIN.
        </Warn>
      </Group>

      <Group title="Device capabilities (same-device Android)">
        <div className="astra-kv-list">
          {capRows.map(([label, ok, capNote]) => (
            <div className="astra-kv-row" key={label}>
              <div>
                <div className="sp-label">{label}</div>
                {capNote && <div className="sp-desc">{capNote}</div>}
              </div>
              <span className={`astra-chip ${ok ? "astra-chip--ok" : "astra-chip--warn"}`}>
                <span className="astra-dot" />
                {loading ? "…" : ok ? "Ready" : "Unavailable"}
              </span>
            </div>
          ))}
        </div>
      </Group>
    </div>
  );
}

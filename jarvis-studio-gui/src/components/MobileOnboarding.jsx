import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Icon from "./Icon";
import AstraBlip from "./AstraBlip";
import AstraLogo from "./AstraLogo";
import { useAndroidBack } from "../hooks/useAndroidBack";
import { checkKey } from "../brain/providers/models";
import { extractProjectId } from "../brain/providers/vertexAuth";
import { splitKeys } from "../brain/resolveConfig";
import { inTauri } from "../brain/tools/httpClient";
import { androidPlatform } from "../brain/platform";
import "./onboarding.css";

/* ASTRA-native first-run onboarding wizard.
 * 5 clear, skippable steps:
 *   1. Welcome & Honest Architecture (local wake vs cloud STT vs LLM vs TTS)
 *   2. AI Provider Keys (live verification against provider)
 *   3. Microphone Permission & Live Check
 *   4. Wake Word & Samsung One UI 8 Battery Guidance
 *   5. Privacy, Permissions & Ready
 */

const PROVIDERS = {
  groq: { name: "Groq", url: "https://console.groq.com/keys", host: "console.groq.com" },
  gemini: {
    name: "Google AI Studio",
    url: "https://aistudio.google.com/apikey",
    host: "aistudio.google.com",
  },
  vertex: {
    name: "Google Cloud",
    url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
    host: "console.cloud.google.com",
  },
};

function openExternal(e, url) {
  if (!inTauri()) return;
  e.preventDefault();
  void invoke("plugin:phone|open_url", { url }).catch(() => {});
}

function useKeyCheck(provider, raw) {
  const keys = useMemo(
    () => (provider === "vertex" ? [raw.trim()].filter(Boolean) : splitKeys(raw)),
    [provider, raw],
  );
  const [done, setDone] = useState({ raw: null, states: [] });
  useEffect(() => {
    if (!keys.length) return undefined;
    let live = true;
    const t = setTimeout(() => {
      void Promise.all(keys.map((k) => checkKey(provider, k))).then(
        (states) => live && setDone({ raw, states }),
      );
    }, 600);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [provider, raw, keys]);

  const total = keys.length;
  if (!total) return { state: "empty", total };
  if (done.raw !== raw) return { state: "checking", total };
  const count = (s) => done.states.filter((x) => x === s).length;
  const bad = count("rejected");
  const state =
    bad === total ? "rejected" : bad ? "partial" : count("ok") === total ? "ok" : "unverified";
  return { state, total, bad };
}

const usable = (c) => c.state === "ok" || c.state === "unverified" || c.state === "partial";

function lampText({ state, total, bad }, okText) {
  switch (state) {
    case "empty":
      return "Not added";
    case "checking":
      return "Checking…";
    case "ok":
      return okText || (total > 1 ? `${total} keys working` : "Working");
    case "unverified":
      return "Couldn't check";
    case "partial":
      return `${bad} of ${total} not accepted`;
    default:
      return "Not accepted";
  }
}

export default function MobileOnboarding({ onSave, onExplore, onClose }) {
  const [step, setStep] = useState(0); // 0: welcome, 1: keys, 2: mic, 3: wake+battery, 4: privacy+ready
  const [groqKey, setGroqKey] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [saJson, setSaJson] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [micStatus, setMicStatus] = useState("idle"); // idle | checking | ok | denied | error
  const [micDetail, setMicDetail] = useState("");

  useAndroidBack(step > 0, () => setStep((s) => Math.max(0, s - 1)));

  const groq = useKeyCheck("groq", groqKey);
  const gemini = useKeyCheck("gemini", geminiKey);
  const vertex = useKeyCheck("vertex", saJson);
  const project = useMemo(() => extractProjectId(saJson), [saJson]);

  const anyKey = usable(groq) || usable(gemini) || usable(vertex);
  const checking = [groq, gemini, vertex].some((c) => c.state === "checking");

  const testMicrophone = async () => {
    setMicStatus("checking");
    setMicDetail("Requesting microphone access…");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setMicStatus("error");
      setMicDetail("Microphone API unavailable in this environment.");
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const active = stream.getAudioTracks().some((t) => t.readyState === "live");
      setMicStatus(active ? "ok" : "error");
      setMicDetail(
        active
          ? "Microphone access verified and live audio track opened."
          : "Permission granted, but no live audio track was available.",
      );
    } catch (e) {
      const denied = /denied|permission|NotAllowed/i.test(String(e?.name || e?.message || e));
      setMicStatus(denied ? "denied" : "error");
      setMicDetail(
        denied
          ? "Microphone permission was denied. Enable it in Android App Settings to use voice."
          : e?.message || "Could not open the microphone.",
      );
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
    }
  };

  const finishSetup = async () => {
    if (!anyKey && !onClose) {
      onExplore?.();
      return;
    }
    if (!anyKey && onClose) {
      onClose();
      return;
    }
    setError("");
    setSaving(true);
    try {
      const cfg = {};
      if (groqKey.trim()) cfg.groq_key = groqKey.trim();
      if (geminiKey.trim()) cfg.gemini_key = geminiKey.trim();
      if (saJson.trim()) {
        cfg.vertex_sa_json = saJson.trim();
        if (project) cfg.vertex_project = project;
      }
      cfg.provider = usable(vertex) ? "vertex" : usable(gemini) ? "gemini" : "groq";
      await onSave?.(cfg);
      onClose?.();
    } catch (e) {
      setError(e?.message || "Couldn't save those keys.");
    } finally {
      setSaving(false);
    }
  };

  const steps = ["Welcome", "AI Keys", "Mic", "Wake", "Ready"];

  return (
    <div className="ob-overlay">
      <div className="ob-card ob-card--mobile" role="dialog" aria-label="ASTRA setup">
        <div className="ob-brand" style={{ justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <AstraLogo size={26} />
            <span className="ob-brand-name">ASTRA</span>
          </div>
          <span className="ob-badge" style={{ fontSize: 11, opacity: 0.75 }}>
            {step + 1} / {steps.length} · {steps[step]}
          </span>
        </div>

        <div style={{ display: "flex", justifyContent: "center", margin: "6px 0 8px" }}>
          <AstraBlip
            status={micStatus === "checking" ? "listening" : "idle"}
            size={48}
            label="ASTRA companion"
          />
        </div>

        {step === 0 && (
          <>
            <h1 className="ob-title">Meet ASTRA</h1>
            <p className="ob-desc">
              Your personal voice-first AI operator. Here is honestly how each layer works:
            </p>
            <div className="ob-note" style={{ textAlign: "left", display: "grid", gap: 6 }}>
              <div><strong>Local wake word:</strong> runs on-device via ONNX (no audio uploaded while idle).</div>
              <div><strong>Speech-to-text:</strong> cloud-based (Groq Whisper or Vertex AI — not offline).</div>
              <div><strong>AI reasoning:</strong> cloud models (Gemini / Groq / Vertex) + local fast router.</div>
              <div><strong>Text-to-speech:</strong> Android offline voice or optional ElevenLabs.</div>
            </div>
            <div className="ob-actions">
              <button type="button" className="ob-btn ob-btn--primary" onClick={() => setStep(1)}>
                Set up ASTRA
              </button>
              <button type="button" className="ob-btn" onClick={onClose || onExplore}>
                Skip for now
              </button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <h1 className="ob-title">Connect AI Providers</h1>
            <p className="ob-desc">
              Keys are encrypted inside Android Keystore on this device. You can add or change them anytime.
            </p>

            <section className={`ob-field ob-field--${gemini.state}`}>
              <div className="ob-field-hd">
                <div className="ob-field-title">
                  <span className="ob-field-name">Gemini (Google AI Studio)</span>
                  <span className="ob-field-purpose">Reasoning &amp; live web search grounding</span>
                </div>
                <span className="ob-lamp">{lampText(gemini)}</span>
              </div>
              <input
                className="ob-input"
                type="password"
                autoComplete="off"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIza…"
              />
              <a
                className="ob-link"
                href={PROVIDERS.gemini.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => openExternal(e, PROVIDERS.gemini.url)}
              >
                Get a Gemini key <Icon name="external" size={12} />
              </a>
            </section>

            <section className={`ob-field ob-field--${groq.state}`}>
              <div className="ob-field-hd">
                <div className="ob-field-title">
                  <span className="ob-field-name">Groq</span>
                  <span className="ob-field-purpose">Fast replies &amp; Whisper speech-to-text</span>
                </div>
                <span className="ob-lamp">{lampText(groq)}</span>
              </div>
              <input
                className="ob-input"
                type="password"
                autoComplete="off"
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
                placeholder="gsk_…"
              />
              <a
                className="ob-link"
                href={PROVIDERS.groq.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => openExternal(e, PROVIDERS.groq.url)}
              >
                Get a Groq key <Icon name="external" size={12} />
              </a>
            </section>

            <p className="ob-note">
              Note: Gemini-only setups can detect “Hey Astra” locally, but transcribing spoken commands requires Groq Whisper (or Vertex AI).
            </p>

            <details className="ob-note">
              <summary style={{ cursor: "pointer" }}>Optional: Vertex AI Service Account JSON</summary>
              <textarea
                className="ob-input"
                rows={3}
                value={saJson}
                onChange={(e) => setSaJson(e.target.value)}
                placeholder='{"type":"service_account",...}'
                style={{ marginTop: 8 }}
              />
            </details>

            <div className="ob-actions">
              <button type="button" className="ob-btn" onClick={() => setStep(0)}>
                Back
              </button>
              <button type="button" className="ob-btn ob-btn--primary" disabled={checking} onClick={() => setStep(2)}>
                {anyKey ? "Continue" : "Skip keys for now"}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h1 className="ob-title">Microphone Check</h1>
            <p className="ob-desc">
              Verify that Android allows ASTRA to open your microphone. Nothing is uploaded during this check.
            </p>
            <div className="ob-actions">
              <button
                type="button"
                className="ob-btn ob-btn--primary"
                disabled={micStatus === "checking"}
                onClick={() => void testMicrophone()}
              >
                <Icon name="mic" size={16} />{" "}
                {micStatus === "checking" ? "Checking…" : micStatus === "ok" ? "Test again" : "Test microphone"}
              </button>
            </div>
            {micDetail && (
              <p className="ob-note" role="status">
                {micDetail}
              </p>
            )}
            <div className="ob-actions">
              <button type="button" className="ob-btn" onClick={() => setStep(1)}>
                Back
              </button>
              <button type="button" className="ob-btn ob-btn--primary" onClick={() => setStep(3)}>
                Continue
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h1 className="ob-title">Wake Word &amp; Battery</h1>
            <p className="ob-desc">
              On Samsung One UI 8, Android can stop background wake-word listening unless ASTRA is allowed to run unrestricted.
            </p>
            <div className="ob-note" style={{ textAlign: "left", display: "grid", gap: 6 }}>
              <div>1. Open App battery settings and choose <strong>Unrestricted</strong>.</div>
              <div>2. Remove ASTRA from <strong>Deep sleeping apps</strong>.</div>
              <div>3. Real-world “Hey Astra” accuracy should be tested in <strong>Settings → Voice → Wake-word diagnostics</strong>.</div>
            </div>
            <div className="ob-actions">
              <button
                type="button"
                className="ob-btn"
                onClick={() => void androidPlatform.system.control("app_battery")}
              >
                Open App battery settings
              </button>
            </div>
            <div className="ob-actions">
              <button type="button" className="ob-btn" onClick={() => setStep(2)}>
                Back
              </button>
              <button type="button" className="ob-btn ob-btn--primary" onClick={() => setStep(4)}>
                Continue
              </button>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <h1 className="ob-title">Privacy &amp; Ready</h1>
            <p className="ob-desc">
              Sensitive actions (WhatsApp, SMS, calls, screen capture) always require your explicit confirmation. You can tap <strong>STOP</strong> anytime to halt speech or tasks.
            </p>
            <div className="ob-actions">
              <button
                type="button"
                className="ob-btn"
                onClick={() => void androidPlatform.openAccessibilitySettings()}
              >
                Optional: Accessibility
              </button>
              <button
                type="button"
                className="ob-btn"
                onClick={() => void androidPlatform.system.control("notifications")}
              >
                Optional: Notifications
              </button>
            </div>
            {error && <p className="ob-error" role="alert">{error}</p>}
            <div className="ob-actions">
              <button type="button" className="ob-btn" onClick={() => setStep(3)}>
                Back
              </button>
              <button
                type="button"
                className="ob-btn ob-btn--primary"
                disabled={saving}
                onClick={() => void finishSetup()}
              >
                {saving ? "Saving…" : anyKey ? "Finish & Open ASTRA" : "Enter ASTRA (Local mode)"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* CameraVqaPanel.jsx — Honest Photo Capture / Image Upload & Offline OCR (Latin + Devanagari).
 * Uses explicit user-triggered Android camera picker (`capture="environment"`) or gallery upload,
 * never claims a silent/background/embedded live camera stream, and releases frames immediately. */
import { useState } from "react";
import { Group, Toggle, Warn } from "../Sheet";
import { offlineOcrBridge, screenCaptureBridge } from "../../brain/platform/phase3Bridge";
import { captureAndAnalyzeScreenOnce, inspectCurrentScreenSafe } from "../../brain/screenAssistant";
import { planScreenUnderstanding } from "../../brain/vision";

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read selected image."));
    reader.readAsDataURL(file);
  });
}

export default function CameraVqaPanel() {
  const [script, setScript] = useState("latin");
  const [cloudConsent, setCloudConsent] = useState(false);
  const [status, setStatus] = useState("");
  const [resultText, setResultText] = useState("");
  const [busy, setBusy] = useState(false);

  const handleImageFile = async (event) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true);
    setResultText("");
    try {
      const base64 = await fileToBase64(file);
      const res = await offlineOcrBridge.recognize({ base64, script });
      if (res.ok) {
        setResultText(String(res.text || ""));
        setStatus(res.summary || "On-device OCR complete. Image released.");
      } else {
        setStatus(res.summary || "Offline OCR unavailable.");
      }
    } catch (err) {
      setStatus(err?.message || "Failed to process image.");
    } finally {
      setBusy(false);
    }
  };

  const inspectScreenSafe = async () => {
    setBusy(true);
    setResultText("");
    try {
      const res = await inspectCurrentScreenSafe();
      setResultText(res.text || "");
      setStatus(res.summary || "Screen inspection finished.");
    } finally {
      setBusy(false);
    }
  };

  const requestSingleShot = async () => {
    setBusy(true);
    setResultText("");
    try {
      const res = await captureAndAnalyzeScreenOnce({
        script,
        userConsentedCloudVision: cloudConsent,
      });
      setResultText(res.text || "");
      setStatus(res.summary || "Single-shot screen capture complete.");
    } finally {
      setBusy(false);
    }
  };

  const clearCachedFrame = async () => {
    const res = await screenCaptureBridge.consume(true);
    setResultText("");
    setStatus(res.summary || "Cached screen frame cleared.");
  };

  const policyNote = planScreenUnderstanding({
    imageBase64: cloudConsent ? "present" : undefined,
    userConsentedVisual: cloudConsent,
  }).reason;

  return (
    <div className="sp-sheet">
      <Group title="Image upload, camera picker & offline OCR">
        <p className="sp-desc">
          Opens Android’s camera picker or file picker only when you tap below — never silently or
          in the background. Images stay on-device for ML Kit OCR (Latin or Hindi/Devanagari) and
          are discarded immediately after extraction.
        </p>
        <div className="sp-field" style={{ marginTop: 8 }}>
          <label className="sp-label" htmlFor="astra-ocr-script">
            OCR script recognizer
          </label>
          <select
            id="astra-ocr-script"
            className="sp-input"
            value={script}
            onChange={(e) => setScript(e.target.value === "devanagari" ? "devanagari" : "latin")}
          >
            <option value="latin">English / Latin (Play Services ML Kit)</option>
            <option value="devanagari">Hindi / Devanagari (Play Services ML Kit)</option>
          </select>
        </div>
        <div className="astra-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
          <label className="sp-btn sp-btn--primary" style={{ cursor: busy ? "wait" : "pointer" }}>
            {busy ? "Processing…" : "Take photo"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleImageFile}
              disabled={busy}
              style={{ display: "none" }}
            />
          </label>
          <label className="sp-btn" style={{ cursor: busy ? "wait" : "pointer" }}>
            Upload image
            <input
              type="file"
              accept="image/*"
              onChange={handleImageFile}
              disabled={busy}
              style={{ display: "none" }}
            />
          </label>
          <button type="button" className="sp-btn" onClick={inspectScreenSafe} disabled={busy}>
            Read screen text
          </button>
          <button type="button" className="sp-btn" onClick={requestSingleShot} disabled={busy}>
            Single-shot capture
          </button>
          <button type="button" className="sp-btn" onClick={clearCachedFrame} disabled={busy}>
            Clear cached frame
          </button>
        </div>
        <Toggle
          checked={cloudConsent}
          onChange={setCloudConsent}
          label="Allow explicit cloud vision upload"
          hint={policyNote}
        />
        {status && (
          <p className="sp-desc" style={{ marginTop: 8 }} role="status">
            {status}
          </p>
        )}
        {resultText && (
          <pre
            className="astra-code-preview"
            style={{ marginTop: 8, whiteSpace: "pre-wrap" }}
            aria-label="Extracted OCR or screen text"
          >
            {resultText}
          </pre>
        )}
        <Warn>
          First offline OCR use requires Google Play Services to finish downloading the selected
          script model. Password, authenticator, and banking/UPI screens are blocked automatically.
        </Warn>
      </Group>
    </div>
  );
}

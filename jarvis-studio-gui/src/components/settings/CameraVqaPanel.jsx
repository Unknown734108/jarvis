/* CameraVqaPanel.jsx — Track D On-Demand Camera VQA & Dual-Script Offline OCR.
 * Zero silent or background camera use: user explicitly triggers capture,
 * chooses Latin or Devanagari (Hindi) on-device ML Kit OCR, or explicitly opts
 * in before allowing cloud vision reasoning. Cached bytes clear immediately.
 */
import { useState } from "react";
import { Group, Toggle, Warn } from "../Sheet";
import {
  offlineOcrBridge,
  screenCaptureBridge,
  screenPrivacyBridge,
} from "../../brain/platform/phase3Bridge";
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
        setStatus(res.summary || "On-device OCR complete.");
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
      const res = await screenPrivacyBridge.safeText();
      if (res.ok) {
        setResultText(String(res.text || ""));
        setStatus(res.summary || "Safe screen text extracted.");
      } else {
        setStatus(res.summary || "Screen text unavailable.");
      }
    } finally {
      setBusy(false);
    }
  };

  const requestSingleShot = async () => {
    setBusy(true);
    try {
      const consent = await screenCaptureBridge.requestConsent();
      setStatus(consent.summary || "Screen capture status updated.");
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
      <Group title="On-demand camera & offline OCR">
        <p className="sp-desc">
          Camera opens only when you tap below — never silently or in the background. Images stay
          on-device for ML Kit OCR (Latin or Hindi/Devanagari) and are released immediately after
          extraction.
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
            {busy ? "Processing…" : "Capture photo for OCR"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleImageFile}
              disabled={busy}
              style={{ display: "none" }}
            />
          </label>
          <button type="button" className="sp-btn" onClick={inspectScreenSafe} disabled={busy}>
            Read screen safely (A11y)
          </button>
          <button type="button" className="sp-btn" onClick={requestSingleShot} disabled={busy}>
            Single-shot screen capture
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
          <p className="sp-desc" style={{ marginTop: 8 }}>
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
          script model (~Latin / Devanagari). Password and banking screens are blocked automatically.
        </Warn>
      </Group>
    </div>
  );
}

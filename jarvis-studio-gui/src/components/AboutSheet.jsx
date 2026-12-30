/* AboutSheet.jsx — Dedicated About ASTRA identity & provenance view. */
import Sheet, { Group } from "./Sheet";
import AstraLogo from "./AstraLogo";
import AstraBlip from "./AstraBlip";
import pkg from "../../package.json";

export default function AboutSheet({ open, onClose, wakePhrase = "astra" }) {
  const version = pkg?.version || "2.5.5";
  return (
    <Sheet open={open} title="About ASTRA" sub="Personal AI Operating System" onClose={onClose}>
      <div className="sp-sheet">
        <div className="astra-about-hero">
          <AstraLogo variant="lockup" width={230} alt="ASTRA — Your Personal AI Companion" />
          <div className="astra-about-marks">
            <AstraBlip status="idle" size={50} interactive={false} />
            <span className="astra-chip">v{version}</span>
            <span className="astra-chip astra-chip--pink">MADE BY ASTRO</span>
          </div>
          <p className="astra-about-sub">
            Autonomous Smart Task &amp; Response Assistant
          </p>
        </div>

        <Group title="Voice & Wake Word">
          <div className="astra-kv-list">
            <div className="astra-kv-row">
              <span className="sp-label">Active wake phrase</span>
              <span className="astra-chip astra-chip--cyan">
                {wakePhrase === "jarvis"
                  ? "Hey Jarvis (legacy)"
                  : wakePhrase === "both"
                    ? "Hey Astra + Jarvis"
                    : "Hey Astra"}
              </span>
            </div>
            <div className="astra-kv-row">
              <div>
                <div className="sp-label">On-device classifier</div>
                <div className="sp-desc">
                  hey_astra.onnx (openWakeWord-compatible, commercial-safe Piper synthetic data —
                  see WAKEWORD-MODEL.md)
                </div>
              </div>
              <span className="astra-chip astra-chip--ok">Offline</span>
            </div>
          </div>
        </Group>

        <Group title="Architecture & Privacy">
          <p className="sp-desc">
            ASTRA combines a Tauri 2 + React/TypeScript shell with a native Kotlin Android operator
            (`com.jarvis.phone`). Provider API keys are stored in Android Keystore on-device and
            never embedded in frontend assets or Git. Sensitive actions follow AUTO / CONFIRM /
            DENIED safety classification.
          </p>
        </Group>

        <Group title="Attribution">
          <p className="sp-desc">
            Original foundation: JARVIS Studio GUI (upstream AnaaySampat/jarvis). Wake-word
            feature extractors: openWakeWord (Apache-2.0). Fonts: Orbitron, Inter, and Share Tech
            Mono (bundled offline). Crafted as ASTRA — <strong>MADE BY ASTRO</strong>.
          </p>
        </Group>
      </div>
    </Sheet>
  );
}

/* InternetCallScreen.jsx — Conventional smartphone incoming & active call UI.
 *
 * STRICT DESIGN RULE (Phase 5 §8):
 *   NO Blip character, NO cartoon expressions, NO holographic orb, NO chatbot UI.
 *   Uses official ASTRA emblem + clean Android telephone controls only.
 */
import { useEffect, useState } from "react";
import astraEmblem from "../assets/brand/astra-emblem.webp";
import Icon from "./Icon";
import "./internetCall.css";

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export default function InternetCallScreen({
  call,
  onAnswer,
  onDecline,
  onToggleMute,
  onToggleSpeaker,
  onEnd,
}) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!call || call.state !== "connected" || !call.connectedAt) {
      return undefined;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - call.connectedAt) / 1000)));
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [call]);

  if (!call || ["idle", "declined", "missed", "cancelled", "ended", "failed"].includes(call.state)) {
    return null;
  }

  const isIncoming = call.state === "ringing";
  const statusLabel = isIncoming
    ? "Incoming voice call"
    : call.state === "connecting"
      ? "Connecting…"
      : call.state === "reconnecting"
        ? "Reconnecting…"
        : call.state === "connected"
          ? "Voice call connected"
          : "Calling…";

  return (
    <div
      className="icall-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={isIncoming ? "ASTRA incoming voice call" : "ASTRA active voice call"}
      data-testid="internet-call-screen"
    >
      <div className="icall-top">
        <span className="icall-status-line">{statusLabel}</span>
        <div className="icall-emblem-wrap" aria-hidden="true">
          <img src={astraEmblem} alt="" className="icall-emblem-img" />
        </div>
        <h2 className="icall-caller">ASTRA</h2>
        {call.state === "connected" && (
          <div className="icall-timer" aria-live="polite">
            {formatDuration(elapsedSec)}
          </div>
        )}
        {call.reason && <div className="icall-reason">{call.reason}</div>}
        {call.state === "connected" && call.voicePhase && call.voicePhase !== "idle" && (
          <div className="icall-voice-pill">{call.voicePhase}</div>
        )}
      </div>

      {isIncoming ? (
        <div className="icall-actions">
          <div className="icall-btn-wrap">
            <button
              type="button"
              className="icall-btn icall-btn--decline"
              onClick={onDecline}
              aria-label="Decline call"
            >
              <Icon name="close" size={26} />
            </button>
            <span>Decline</span>
          </div>
          <div className="icall-btn-wrap">
            <button
              type="button"
              className="icall-btn icall-btn--answer"
              onClick={onAnswer}
              aria-label="Answer call"
            >
              <Icon name="phoneCall" size={26} />
            </button>
            <span>Answer</span>
          </div>
        </div>
      ) : (
        <div className="icall-actions">
          <div className="icall-btn-wrap">
            <button
              type="button"
              className={`icall-btn${call.muted ? " icall-btn--active" : ""}`}
              onClick={onToggleMute}
              aria-pressed={Boolean(call.muted)}
              aria-label={call.muted ? "Unmute microphone" : "Mute microphone"}
            >
              <Icon name={call.muted ? "mute" : "mic"} size={24} />
            </button>
            <span>{call.muted ? "Unmute" : "Mute"}</span>
          </div>
          <div className="icall-btn-wrap">
            <button
              type="button"
              className={`icall-btn${call.speakerOn ? " icall-btn--active" : ""}`}
              onClick={onToggleSpeaker}
              aria-pressed={Boolean(call.speakerOn)}
              aria-label={call.speakerOn ? "Switch to earpiece" : "Turn on speaker"}
            >
              <Icon name="volume" size={24} />
            </button>
            <span>Speaker</span>
          </div>
          <div className="icall-btn-wrap">
            <button
              type="button"
              className="icall-btn icall-btn--end"
              onClick={onEnd}
              aria-label="End call"
            >
              <Icon name="close" size={26} />
            </button>
            <span>End</span>
          </div>
        </div>
      )}
    </div>
  );
}

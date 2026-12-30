/* AstraHome.jsx — Voice-first ASTRA Command Center.
 * Strictly honest: displays ONLY real provider, wake-word, task, reminder, and activity states. */
import { useEffect, useState } from "react";
import AstraLogo from "../components/AstraLogo";
import AstraBlip from "../components/AstraBlip";
import WaitingCard from "../components/WaitingCard";
import Icon from "../components/Icon";
import { stripMarkdownForSpeech } from "../brain/formatting";

function greetingFor(hour) {
  if (hour < 5) return "Good evening";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function wakeSummary(sysInfo) {
  if (sysInfo?.wake_word === false) {
    return { tone: "", label: "Wake off", detail: "Wake word disabled in Settings." };
  }
  const wh = sysInfo?.wake_health;
  const sttReady = Boolean(sysInfo?.stt_ready ?? (sysInfo?.has_groq_key || sysInfo?.has_vertex_sa));
  const state = wh?.state || sysInfo?.wake_state || "starting";
  if (state === "error") {
    return { tone: "as-pill--danger", label: "Wake error", detail: wh?.error || "Wake engine stopped." };
  }
  if (state === "degraded") {
    return { tone: "as-pill--warn", label: "Wake degraded", detail: wh?.error || "Check mic status." };
  }
  if ((state === "listening" || state === "capturing") && sttReady) {
    return { tone: "as-pill--ok", label: "Hey Astra ready", detail: "Local detector + speech recognition active." };
  }
  if (state === "listening" || state === "capturing") {
    return {
      tone: "as-pill--warn",
      label: "STT key needed",
      detail: "Local wake active; add Groq key or Vertex SA to transcribe voice.",
    };
  }
  return { tone: "", label: "Wake starting", detail: "Waiting for native wake service status." };
}

function providerSummary(sysInfo) {
  const configured = Boolean(
    sysInfo?.has_gemini_key ||
      sysInfo?.has_groq_key ||
      sysInfo?.has_vertex_sa ||
      sysInfo?.has_openrouter_key ||
      sysInfo?.has_mistral_key ||
      sysInfo?.has_nvidia_key,
  );
  if (!configured) return { tone: "as-pill--warn", label: "No AI key" };
  const label = sysInfo?.provider ? String(sysInfo.provider).toUpperCase() : "AI ready";
  return { tone: "as-pill--cyan", label };
}

const STATUS_COPY = {
  idle: "Standing by",
  listening: "Listening…",
  thinking: "Thinking…",
  working: "Processing…",
  speaking: "Speaking",
};

const QUICK_ACTIONS = [
  { id: "chat", label: "New Chat", sub: "Ask or write", icon: "chat", tab: "chat" },
  { id: "reminder", label: "Reminder", sub: "OS alarm", icon: "bell", tab: "tools", section: "reminders" },
  { id: "screen", label: "Understand Screen", sub: "Single-shot", icon: "monitor", tab: "tools", section: "screen" },
  { id: "vision", label: "Analyze Image", sub: "Photo / OCR", icon: "camera", tab: "tools", section: "vision" },
  { id: "activity", label: "Activity", sub: "Real timeline", icon: "activity", tab: "activity" },
  { id: "tools", label: "Phone Tools", sub: "All capabilities", icon: "grid", tab: "tools", section: "overview" },
];

export default function AstraHome({
  status = "idle",
  blipStatus = "idle",
  blipAttention = false,
  blipEmotion = null,
  activeTask,
  messages = [],
  sysInfo,
  waitingItems = [],
  upcomingReminders = [],
  latestEvent = null,
  onOpenWaiting,
  onListen,
  onStop,
  onSend,
  onNavigate,
  onOpenSettingsPage,
}) {
  const [askText, setAskText] = useState("");
  const [hour, setHour] = useState(() => new Date().getHours());

  useEffect(() => {
    const id = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(id);
  }, []);

  const busy = status !== "idle" && status !== "listening";
  const wake = wakeSummary(sysInfo);
  const prov = providerSummary(sysInfo);

  const lastReplyAt = messages.map((m) => m.role === "jarvis").lastIndexOf(true);
  const lastReply = lastReplyAt >= 0 ? messages[lastReplyAt] : null;
  const lastAsk = messages
    .slice(0, lastReplyAt >= 0 ? lastReplyAt : messages.length)
    .reverse()
    .find((m) => m.role === "user");
  const replyPreview = lastReply ? stripMarkdownForSpeech(lastReply.text || "").replace(/\s+/g, " ") : "";

  const submitAsk = (e) => {
    e.preventDefault();
    const t = askText.trim();
    if (!t) return;
    setAskText("");
    onSend(t);
  };

  return (
    <div className="as-page">
      <header className="as-top">
        <div className="as-brand">
          <AstraLogo size={26} />
          <span className="as-brand-name">ASTRA</span>
        </div>
        <button
          type="button"
          className={`as-pill ${prov.tone}`}
          onClick={() => onOpenSettingsPage?.("keys")}
          aria-label={`AI provider status: ${prov.label}`}
        >
          <span className="as-dot" />
          {prov.label}
        </button>
      </header>

      <section className="as-card as-card--accent as-hero" aria-label="ASTRA Command Center">
        <div>
          <div className="as-hero-greet">{greetingFor(hour)}</div>
          <h1 className="as-hero-title">Command Center</h1>
        </div>

        <div
          className={`as-hero-orbit${status === "listening" ? " is-listening" : busy ? " is-busy" : ""}`}
        >
          <AstraBlip
            status={blipStatus}
            attention={blipAttention}
            emotion={blipEmotion}
            size={52}
            onClick={busy ? onStop : onListen}
            label={busy ? "Stop ASTRA" : status === "listening" ? "Stop and send" : "Talk to ASTRA"}
          />
        </div>

        <div className="as-hero-status" role="status">
          {STATUS_COPY[status] || STATUS_COPY.idle}
        </div>
        <div className="as-hero-sub">
          {status === "working" && activeTask?.goal ? activeTask.goal : wake.detail}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
          <button
            type="button"
            className={`as-pill ${wake.tone}`}
            onClick={() => onOpenSettingsPage?.("voice")}
          >
            <span className="as-dot" />
            {wake.label}
          </button>
          {sysInfo?.tts === "elevenlabs" && (
            <span className={`as-pill ${sysInfo?.has_elevenlabs_key ? "as-pill--pink" : "as-pill--warn"}`}>
              {sysInfo?.has_elevenlabs_key ? "ElevenLabs TTS" : "TTS key missing"}
            </span>
          )}
        </div>

        <button
          type="button"
          className={`as-voice-cta${busy ? " as-voice-cta--stop" : status === "listening" ? " as-voice-cta--listening" : ""}`}
          onClick={busy ? onStop : onListen}
        >
          <Icon name={busy || status === "listening" ? "stop" : "mic"} size={18} />
          {busy ? "Stop ASTRA" : status === "listening" ? "Stop & Send" : "Tap to Talk"}
        </button>

        <form className="as-ask" onSubmit={submitAsk}>
          <input
            className="as-input"
            value={askText}
            onChange={(e) => setAskText(e.target.value)}
            placeholder="Ask ASTRA anything…"
            aria-label="Ask ASTRA"
            enterKeyHint="send"
          />
          <button
            type="submit"
            className="as-icon-btn as-icon-btn--primary"
            disabled={!askText.trim()}
            aria-label="Send message"
          >
            <Icon name="send" size={18} />
          </button>
        </form>
      </section>

      <WaitingCard items={waitingItems} onOpenItem={onOpenWaiting} />

      {lastReply && (
        <section className="as-card" aria-label="Latest response">
          <div className="as-card-head">
            <h2 className="as-card-title">Last Response</h2>
            <button type="button" className="as-link-btn" onClick={() => onNavigate("chat")}>
              Open Chat
            </button>
          </div>
          <button type="button" className="as-reply-preview" onClick={() => onNavigate("chat")}>
            {lastAsk && <span className="as-reply-q">{lastAsk.text}</span>}
            <span className="as-reply-a">{replyPreview || (lastReply.streaming ? "…" : "Done — open chat to view.")}</span>
          </button>
        </section>
      )}

      <section className="as-card" aria-label="Quick actions">
        <div className="as-card-head">
          <h2 className="as-card-title">Quick Actions</h2>
        </div>
        <div className="as-grid">
          {QUICK_ACTIONS.map((a) => (
            <button
              key={a.id}
              type="button"
              className="as-action"
              onClick={() => onNavigate(a.tab, a.section)}
            >
              <Icon name={a.icon} size={18} />
              <div>
                <div className="as-action-label">{a.label}</div>
                <div className="as-action-sub">{a.sub}</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {(upcomingReminders.length > 0 || latestEvent) && (
        <section className="as-card" aria-label="Overview">
          <div className="as-card-head">
            <h2 className="as-card-title">Overview</h2>
            <button type="button" className="as-link-btn" onClick={() => onNavigate("activity")}>
              View Activity
            </button>
          </div>
          <div className="as-list">
            {upcomingReminders.slice(0, 2).map((r) => (
              <div className="as-row" key={r.id}>
                <div className="as-row-top">
                  <span className="as-row-title">{r.label}</span>
                  <span className={`as-pill ${r.status === "scheduled" ? "as-pill--ok" : r.status === "failed" ? "as-pill--danger" : "as-pill--warn"}`}>
                    {r.status}
                  </span>
                </div>
                <div className="as-row-meta">{new Date(r.triggerAtMs).toLocaleString()}</div>
              </div>
            ))}
            {latestEvent && (
              <div className="as-row">
                <div className="as-row-top">
                  <span className="as-row-title">{latestEvent.title}</span>
                  <span className="as-pill">{latestEvent.category}</span>
                </div>
                <div className="as-row-desc">{latestEvent.detail}</div>
                <div className="as-row-meta">
                  {new Date(latestEvent.ts).toLocaleString()} · {latestEvent.outcome}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

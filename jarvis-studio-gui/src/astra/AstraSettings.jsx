/* AstraSettings.jsx — Modular, categorized Settings hub for ASTRA mobile.
 * Routes cleanly into individual Settings sub-pages without presenting one giant wall. */
import Icon from "../components/Icon";

const SECTIONS = [
  {
    title: "Intelligence & Voice",
    items: [
      { id: "models", icon: "spark", title: "AI Providers & Models", desc: "Routing, provider choice & Auto selection" },
      { id: "keys", icon: "key", title: "API Keys", desc: "Encrypted in Android Keystore" },
      { id: "routing", icon: "route", title: "Routing & Quota", desc: "Fallback order & rate-limit recovery" },
      { id: "voice", icon: "volume", title: "Voice, Speech & Wake Word", desc: "Hey Astra diagnostics, TTS & sensitivity" },
    ],
  },
  {
    title: "Permissions, Privacy & Safety",
    items: [
      { id: "diagnostics", icon: "wrench", title: "Permissions & Ecosystem Health", desc: "Mic, battery (One UI), A11y & diagnostics export" },
      { id: "privacy", icon: "shield", title: "Privacy & Offline Mode", desc: "Emergency STOP, offline mode & EN/HI/Hinglish" },
      { id: "audit", icon: "lock", title: "Action Audit Log", desc: "AUTO / CONFIRM / DENIED decisions" },
      { id: "voice_identity", icon: "mic", title: "Voice Identity", desc: "Unbundled pending cleared model license" },
    ],
  },
  {
    title: "Data, Memory & Personalization",
    items: [
      { id: "action:memory", icon: "memory", title: "Memory & Provenance", desc: "Inspect, edit or forget saved facts" },
      { id: "backup", icon: "download", title: "Backup & Restore", desc: "Local export (optional AES-256-GCM)" },
      { id: "usage", icon: "chart", title: "Usage & Safety Caps", desc: "Tracked requests & daily guardrails" },
      { id: "personality", icon: "sparkle", title: "Personality & Appearance", desc: "Tone, wit & assistant preferences" },
      { id: "interface", icon: "layout", title: "Home Theme & Colors", desc: "Customize palette, Blip & density" },
    ],
  },
  {
    title: "Connections & About",
    items: [
      { id: "linked", icon: "phone", title: "Paired Devices & WhatsApp", desc: "PC companion & notification replies" },
      { id: "direct_connect", icon: "phoneCall", title: "Calling Status (Stage 2C pending)", desc: "Cellular call status & future internet calling" },
      { id: "calendar", icon: "calendar", title: "Calendar & Location", desc: "Agenda sync & weather pin" },
      { id: "files", icon: "folder", title: "Files & Storage", desc: "Granted read-only folder" },
      { id: "action:onboarding", icon: "check", title: "Run Setup Guide", desc: "Mic test, wake word & One UI battery steps" },
    ],
  },
];

export default function AstraSettings({
  sysInfo,
  pcState,
  onOpenSettingsPage,
  onOpenMemory,
  onRunOnboarding,
}) {
  const keyCount = ["gemini_key", "groq_key", "vertex_sa", "elevenlabs_key", "openrouter_key", "mistral_key", "nvidia_key", "tavily_key"]
    .filter((k) => sysInfo?.[`has_${k}`])
    .length;

  const handleOpen = (id) => {
    if (id === "action:memory") return onOpenMemory?.();
    if (id === "action:onboarding") return onRunOnboarding?.();
    onOpenSettingsPage?.(id);
  };

  return (
    <div className="as-page">
      <header className="as-top">
        <div>
          <h1 className="as-page-title">SETTINGS</h1>
          <p className="as-page-sub">
            {keyCount} credential(s) stored · PC {pcState === "online" ? "connected" : "offline"}
          </p>
        </div>
      </header>

      {SECTIONS.map((sec) => (
        <section className="as-card" key={sec.title}>
          <div className="as-card-head">
            <h2 className="as-card-title">{sec.title}</h2>
          </div>
          <div className="as-list">
            {sec.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="as-setting-row"
                onClick={() => handleOpen(item.id)}
              >
                <span className="as-setting-ico">
                  <Icon name={item.icon} size={17} />
                </span>
                <span className="as-setting-main">
                  <span className="as-setting-title" style={{ display: "block" }}>{item.title}</span>
                  <span className="as-setting-desc" style={{ display: "block" }}>{item.desc}</span>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";

/** Clean mobile header actions: 3 high-frequency controls + frosted overflow menu
 *  so the ASTRA brand mark stays prominently visible with zero horizontal scrolling.
 */
export default function MobileQuickControls({
  muted,
  onMute,
  onSettings,
  onGestures,
  onDevices,
  onTasks,
  onCustomize,
  onPhone,
  onSearch,
  taskActive,
  cameraActive,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setMoreOpen(false);
    };
    const onKey = (e) => e.key === "Escape" && setMoreOpen(false);
    document.addEventListener("pointerdown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const overflow = [
    { label: "Gestures", icon: "hand", run: onGestures, active: cameraActive },
    { label: "Tasks", icon: "activity", run: onTasks, active: taskActive },
    { label: "Look & Blip", name: "Customize the home screen", icon: "palette", run: onCustomize },
    { label: "Phone controls", name: "Device controls", icon: "power", run: onPhone },
    { label: "Command search", name: "Command palette", icon: "search", run: onSearch },
  ];
  const anyOverflowActive = Boolean(taskActive || cameraActive);

  return (
    <div className="mqc-wrap" ref={wrapRef}>
      <nav className="mobile-quick-controls" aria-label="Quick controls">
        <button
          type="button"
          className={muted ? "is-muted" : undefined}
          aria-label={muted ? "Unmute ASTRA" : "Mute ASTRA (text only)"}
          aria-pressed={muted}
          data-gesture-safe="true"
          onClick={onMute}
        >
          <Icon name={muted ? "mute" : "volume"} size={19} />
        </button>
        <button
          type="button"
          aria-label="Devices"
          data-gesture-safe="true"
          onClick={onDevices}
        >
          <Icon name="monitor" size={19} />
        </button>
        <button
          type="button"
          aria-label="Settings"
          data-gesture-safe="true"
          onClick={onSettings}
        >
          <Icon name="settings" size={19} />
        </button>
        <button
          type="button"
          className={moreOpen || anyOverflowActive ? "is-active" : undefined}
          aria-label="More actions"
          aria-expanded={moreOpen}
          aria-haspopup="menu"
          data-gesture-safe="true"
          onClick={() => setMoreOpen((v) => !v)}
        >
          <Icon name="more" size={20} />
          {anyOverflowActive && <i aria-hidden="true" />}
        </button>
      </nav>

      {moreOpen && (
        <div className="mqc-menu" role="menu" aria-label="More quick actions">
          {overflow.map(({ label, name, icon, run, active }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className={`mqc-item${active ? " is-active" : ""}`}
              aria-label={name || label}
              onClick={() => {
                setMoreOpen(false);
                run?.();
              }}
            >
              <Icon name={icon} size={17} />
              <span>{label}</span>
              {active && <span className="mqc-dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

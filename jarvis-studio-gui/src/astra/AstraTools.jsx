/* AstraTools.jsx — Dedicated Tools & Capabilities hub.
 * Every capability shows honest availability, required permissions, and real execution paths.
 * Stage 2C Internet-Only AI Calling stays explicitly marked unavailable — zero fake states. */
import { useMemo, useState } from "react";
import Icon from "../components/Icon";
import CameraVqaPanel from "../components/settings/CameraVqaPanel";
import { sharedReminderStore } from "../brain/reminderStore";
import { sharedMissionStore } from "../brain/missions";
import {
  captureAndAnalyzeScreenOnce,
  inspectCurrentScreenSafe,
} from "../brain/screenAssistant";
import { recordActivityEvent } from "../brain/eventLogSync";

function reminderTone(status) {
  if (status === "scheduled") return "as-pill--ok";
  if (status === "failed") return "as-pill--danger";
  if (status === "cancelled") return "";
  return "as-pill--warn";
}

function defaultReminderInput() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setSeconds(0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AstraTools({
  section = "overview",
  onSection,
  sysInfo,
  appControlOn,
  runAction,
  onSendToChat,
  onPrefillChat,
  onOpenMemory,
  onOpenSkills,
  onOpenHandsFree,
  onOpenSettingsPage,
  onNotify,
  onDataChanged,
  dataTick = 0,
}) {
  // Reminders state
  const [remLabel, setRemLabel] = useState("");
  const [remWhen, setRemWhen] = useState(() => defaultReminderInput());
  const [remDaily, setRemDaily] = useState(false);
  const [remEditId, setRemEditId] = useState(null);
  const [remBusy, setRemBusy] = useState(false);
  const [remNote, setRemNote] = useState("");

  // Screen understanding state
  const [screenScript, setScreenScript] = useState("latin");
  const [screenConsentCloud, setScreenConsentCloud] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  const [screenResult, setScreenResult] = useState(null);

  // Missions state
  const [missionGoal, setMissionGoal] = useState("");
  const [missionNote, setMissionNote] = useState("");

  const reminders = useMemo(() => {
    void dataTick;
    return sharedReminderStore.list({ includeCancelled: true });
  }, [dataTick]);

  const missions = useMemo(() => {
    void dataTick;
    return sharedMissionStore.list();
  }, [dataTick]);

  const hasLlmKey = Boolean(
    sysInfo?.has_gemini_key ||
      sysInfo?.has_groq_key ||
      sysInfo?.has_vertex_sa ||
      sysInfo?.has_openrouter_key ||
      sysInfo?.has_mistral_key ||
      sysInfo?.has_nvidia_key,
  );

  const saveReminder = async (e) => {
    e.preventDefault();
    const label = remLabel.trim();
    const ms = new Date(remWhen).getTime();
    if (!label || !Number.isFinite(ms) || ms <= 0) {
      setRemNote("Enter both a reminder label and a valid date/time.");
      return;
    }
    setRemBusy(true);
    setRemNote("");
    try {
      const saved = remEditId
        ? await sharedReminderStore.update(remEditId, { label, triggerAtMs: ms, recurringDaily: remDaily })
        : await sharedReminderStore.create({ label, triggerAtMs: ms, recurringDaily: remDaily });
      setRemNote(
        saved.status === "scheduled"
          ? `Scheduled${saved.exact ? " (exact)" : " (inexact fallback)"}${saved.notificationsEnabled === false ? " — enable notifications in Android settings." : "."}`
          : saved.lastError || `Status: ${saved.status}.`,
      );
      setRemLabel("");
      setRemEditId(null);
      setRemDaily(false);
      onDataChanged?.();
    } catch (err) {
      setRemNote(err instanceof Error ? err.message : String(err));
    } finally {
      setRemBusy(false);
    }
  };

  const runSafeScreen = async () => {
    setScreenBusy(true);
    setScreenResult(null);
    try {
      const res = await inspectCurrentScreenSafe();
      setScreenResult(res);
      onDataChanged?.();
    } finally {
      setScreenBusy(false);
    }
  };

  const runSingleShotCapture = async () => {
    setScreenBusy(true);
    setScreenResult(null);
    try {
      const res = await captureAndAnalyzeScreenOnce({
        script: screenScript,
        userConsentedCloudVision: screenConsentCloud,
      });
      setScreenResult(res);
      onDataChanged?.();
    } finally {
      setScreenBusy(false);
    }
  };

  const createMissionDraft = (e) => {
    e.preventDefault();
    const goal = missionGoal.trim();
    if (!goal) return;
    const created = sharedMissionStore.create({
      goal,
      steps: [
        { id: "s1", label: "Review goal & required permissions", readOnly: true },
        { id: "s2", label: "Confirm any external action before execution", readOnly: false },
      ],
    });
    void recordActivityEvent({
      category: "mission",
      title: `Mission plan saved: ${goal.slice(0, 50)}`,
      detail: "Created as read-only plan — requires manual review & approval.",
      outcome: "pending",
      dedupeKey: `mission_create_${created.id}`,
    });
    setMissionGoal("");
    setMissionNote("Saved as a read-only mission plan. ASTRA does not run background autonomous loops yet.");
    onDataChanged?.();
  };

  const backHeader = (title, sub) => (
    <header className="as-top">
      <div>
        <button
          type="button"
          className="as-link-btn"
          style={{ paddingLeft: 0 }}
          onClick={() => onSection("overview")}
        >
          ← All Tools
        </button>
        <h1 className="as-page-title">{title}</h1>
        <p className="as-page-sub">{sub}</p>
      </div>
    </header>
  );

  if (section === "reminders") {
    return (
      <div className="as-page">
        {backHeader("REMINDERS", "Synced to Android AlarmManager with honest scheduling status")}
        <form className="as-card" onSubmit={saveReminder}>
          <div className="as-card-head">
            <h2 className="as-card-title">{remEditId ? "Edit Reminder" : "New Reminder"}</h2>
            {remEditId && (
              <button
                type="button"
                className="as-link-btn"
                onClick={() => {
                  setRemEditId(null);
                  setRemLabel("");
                  setRemDaily(false);
                }}
              >
                Cancel edit
              </button>
            )}
          </div>
          <div className="as-list">
            <input
              className="as-input"
              value={remLabel}
              onChange={(e) => setRemLabel(e.target.value)}
              placeholder="What should ASTRA remind you about?"
              aria-label="Reminder label"
            />
            <input
              className="as-input"
              type="datetime-local"
              value={remWhen}
              onChange={(e) => setRemWhen(e.target.value)}
              aria-label="Reminder time"
            />
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--astra-muted)" }}>
              <input
                type="checkbox"
                checked={remDaily}
                onChange={(e) => setRemDaily(e.target.checked)}
              />
              Repeat daily
            </label>
            <button type="submit" className="as-btn as-btn--primary" disabled={remBusy}>
              {remBusy ? "Scheduling…" : remEditId ? "Update & Schedule" : "Save & Schedule"}
            </button>
            {remNote && <p className="as-row-desc" role="status">{remNote}</p>}
          </div>
        </form>

        <section className="as-card">
          <div className="as-card-head">
            <h2 className="as-card-title">Saved Reminders</h2>
            <button
              type="button"
              className="as-link-btn"
              onClick={async () => {
                const res = await sharedReminderStore.reconcile();
                setRemNote(res.note);
                onDataChanged?.();
              }}
            >
              Reconcile
            </button>
          </div>
          {reminders.length === 0 ? (
            <div className="as-empty">No reminders saved yet.</div>
          ) : (
            <div className="as-list">
              {reminders.map((r) => (
                <div className="as-row" key={r.id}>
                  <div className="as-row-top">
                    <span className="as-row-title">{r.label}</span>
                    <span className={`as-pill ${reminderTone(r.status)}`}>{r.status}</span>
                  </div>
                  <div className="as-row-meta">
                    {new Date(r.triggerAtMs).toLocaleString()}
                    {r.recurringDaily ? " · daily" : ""}
                    {r.exact === true ? " · exact alarm" : r.exact === false ? " · inexact alarm" : ""}
                  </div>
                  {r.lastError && <div className="as-row-desc">{r.lastError}</div>}
                  {r.status !== "cancelled" && (
                    <div className="as-row-actions">
                      <button
                        type="button"
                        className="as-btn"
                        onClick={() => {
                          const d = new Date(r.triggerAtMs);
                          const pad = (n) => String(n).padStart(2, "0");
                          setRemEditId(r.id);
                          setRemLabel(r.label);
                          setRemDaily(Boolean(r.recurringDaily));
                          setRemWhen(
                            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
                          );
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="as-btn as-btn--danger"
                        onClick={async () => {
                          await sharedReminderStore.cancel(r.id);
                          onDataChanged?.();
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (section === "screen") {
    return (
      <div className="as-page">
        {backHeader("SCREEN UNDERSTANDING", "Accessibility-first, single-shot consent only, privacy-filtered")}
        <section className="as-card">
          <div className="as-row-desc" style={{ marginBottom: 10 }}>
            ASTRA checks readable screen text via Accessibility first. Screenshots require your explicit
            single-shot consent, block password/banking/UPI apps automatically, and clear immediately after use.
          </div>
          <div className="as-list">
            <select
              className="as-input"
              aria-label="Screen OCR language script"
              value={screenScript}
              onChange={(e) => setScreenScript(e.target.value === "devanagari" ? "devanagari" : "latin")}
            >
              <option value="latin">English / Latin OCR (ML Kit)</option>
              <option value="devanagari">Hindi / Devanagari OCR (ML Kit)</option>
            </select>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--astra-muted)" }}>
              <input
                type="checkbox"
                checked={screenConsentCloud}
                onChange={(e) => setScreenConsentCloud(e.target.checked)}
              />
              Allow sending this single frame to cloud Vision (explicit opt-in)
            </label>
            <div className="as-row-actions">
              <button type="button" className="as-btn as-btn--cyan" disabled={screenBusy} onClick={() => void runSafeScreen()}>
                {screenBusy ? "Reading…" : "Read screen text (safe)"}
              </button>
              <button type="button" className="as-btn as-btn--primary" disabled={screenBusy} onClick={() => void runSingleShotCapture()}>
                {screenBusy ? "Capturing…" : "Single-shot screen capture"}
              </button>
            </div>
          </div>

          {screenResult && (
            <div style={{ marginTop: 12 }}>
              <div className="as-row-top">
                <span className={`as-pill ${screenResult.ok ? "as-pill--ok" : "as-pill--warn"}`}>
                  {screenResult.source.replace("_", " ")}
                </span>
                {screenResult.text && (
                  <button
                    type="button"
                    className="as-link-btn"
                    onClick={() => onSendToChat(`Explain this screen text:\n\n${screenResult.text.slice(0, 3000)}`)}
                  >
                    Ask ASTRA in Chat
                  </button>
                )}
              </div>
              <p className="as-row-desc" style={{ marginTop: 6 }}>{screenResult.summary}</p>
              {screenResult.text && <pre className="as-pre">{screenResult.text}</pre>}
            </div>
          )}
        </section>
      </div>
    );
  }

  if (section === "vision") {
    return (
      <div className="as-page">
        {backHeader("IMAGE ANALYSIS & OCR", "Explicit photo capture or image upload — no background camera")}
        <div className="as-note">
          This build uses Android’s camera picker or gallery upload on explicit tap (not an embedded live camera stream).
        </div>
        <CameraVqaPanel />
      </div>
    );
  }

  if (section === "missions") {
    return (
      <div className="as-page">
        {backHeader("MISSIONS & PLANS", "Read-only-by-default goal plans with approval gates")}
        <div className="as-note">
          Missions store budgeted plans for review and manual approval. Unattended autonomous execution is not active in this build.
        </div>
        <form className="as-card" onSubmit={createMissionDraft}>
          <h2 className="as-card-title" style={{ marginBottom: 8 }}>Draft a Mission Plan</h2>
          <div className="as-ask">
            <input
              className="as-input"
              value={missionGoal}
              onChange={(e) => setMissionGoal(e.target.value)}
              placeholder="e.g. Review weekly tasks and draft summary"
              aria-label="Mission goal"
            />
            <button type="submit" className="as-btn as-btn--primary" disabled={!missionGoal.trim()}>
              Save
            </button>
          </div>
          {missionNote && <p className="as-row-desc" style={{ marginTop: 8 }}>{missionNote}</p>}
        </form>
        <section className="as-card">
          <h2 className="as-card-title" style={{ marginBottom: 8 }}>Saved Missions</h2>
          {missions.length === 0 ? (
            <div className="as-empty">No mission plans saved yet.</div>
          ) : (
            <div className="as-list">
              {missions.map((m) => (
                <div className="as-row" key={m.id}>
                  <div className="as-row-top">
                    <span className="as-row-title">{m.goal}</span>
                    <span className="as-pill">{m.status.replace("_", " ")}</span>
                  </div>
                  <div className="as-row-meta">
                    {m.steps.filter((s) => s.status === "completed").length}/{m.steps.length} steps · read-only default
                  </div>
                  <div className="as-row-actions">
                    {(m.status === "active" || m.status === "awaiting_approval") && (
                      <button
                        type="button"
                        className="as-btn"
                        onClick={() => {
                          sharedMissionStore.setStatus(m.id, "paused");
                          onDataChanged?.();
                        }}
                      >
                        Pause
                      </button>
                    )}
                    {m.status === "paused" && (
                      <button
                        type="button"
                        className="as-btn"
                        onClick={() => {
                          sharedMissionStore.setStatus(m.id, "active");
                          onDataChanged?.();
                        }}
                      >
                        Resume
                      </button>
                    )}
                    {m.status !== "cancelled" && m.status !== "completed" && (
                      <button
                        type="button"
                        className="as-btn as-btn--danger"
                        onClick={() => {
                          sharedMissionStore.setStatus(m.id, "cancelled");
                          onDataChanged?.();
                        }}
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      className="as-btn"
                      onClick={() => {
                        sharedMissionStore.remove(m.id);
                        onDataChanged?.();
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="as-page">
      <header className="as-top">
        <div>
          <h1 className="as-page-title">TOOLS</h1>
          <p className="as-page-sub">Honest capability status &amp; real launchers</p>
        </div>
      </header>

      <section className="as-card">
        <div className="as-card-head">
          <h2 className="as-card-title">Screen, Vision &amp; Planning</h2>
        </div>
        <div className="as-grid">
          <button type="button" className="as-action" onClick={() => onSection("reminders")}>
            <Icon name="bell" size={18} />
            <div>
              <div className="as-action-label">Reminders</div>
              <div className="as-action-sub">AlarmManager · {reminders.filter((r) => r.status !== "cancelled").length} active</div>
            </div>
          </button>
          <button type="button" className="as-action" onClick={() => onSection("screen")}>
            <Icon name="monitor" size={18} />
            <div>
              <div className="as-action-label">Screen Reader</div>
              <div className="as-action-sub">{appControlOn ? "A11y ready" : "Consent capture"}</div>
            </div>
          </button>
          <button type="button" className="as-action" onClick={() => onSection("vision")}>
            <Icon name="camera" size={18} />
            <div>
              <div className="as-action-label">Photo / OCR</div>
              <div className="as-action-sub">Upload &amp; ML Kit</div>
            </div>
          </button>
          <button type="button" className="as-action" onClick={() => onSection("missions")}>
            <Icon name="activity" size={18} />
            <div>
              <div className="as-action-label">Missions</div>
              <div className="as-action-sub">Plan review · {missions.length}</div>
            </div>
          </button>
        </div>
      </section>

      <section className="as-card">
        <div className="as-card-head">
          <h2 className="as-card-title">Phone &amp; App Actions</h2>
          <span className={`as-pill ${hasLlmKey ? "as-pill--ok" : "as-pill--warn"}`}>
            {hasLlmKey ? "Ready" : "Local only"}
          </span>
        </div>
        <div className="as-list">
          <div className="as-row">
            <div className="as-row-top">
              <span className="as-row-title">Open YouTube search</span>
              <span className="as-pill as-pill--ok">Available</span>
            </div>
            <div className="as-row-desc">Targets YouTube video app separately from YouTube Music.</div>
            <div className="as-row-actions">
              <button
                type="button"
                className="as-btn as-btn--cyan"
                onClick={() => onPrefillChat("Search YouTube for lofi beats")}
              >
                Try in Chat
              </button>
            </div>
          </div>
          <div className="as-row">
            <div className="as-row-top">
              <span className="as-row-title">WhatsApp &amp; SMS</span>
              <span className="as-pill as-pill--pink">Approval required</span>
            </div>
            <div className="as-row-desc">Requires Contacts + explicit R2 approval before sending.</div>
            <div className="as-row-actions">
              <button
                type="button"
                className="as-btn"
                onClick={() => onPrefillChat("Message Mom on WhatsApp: I'll be late today")}
              >
                Draft in Chat
              </button>
              <button
                type="button"
                className="as-btn"
                onClick={() => onOpenSettingsPage?.("linked")}
              >
                Configure
              </button>
            </div>
          </div>
          <div className="as-row">
            <div className="as-row-top">
              <span className="as-row-title">Internet-Only AI Calling</span>
              <span className="as-pill as-pill--warn">Stage 2C</span>
            </div>
            <div className="as-row-desc">
              LiveKit &amp; FCM transport are not bundled in this build yet. Conventional call status lives in Settings.
            </div>
          </div>
        </div>
      </section>

      <section className="as-card">
        <div className="as-card-head">
          <h2 className="as-card-title">Knowledge &amp; Controls</h2>
        </div>
        <div className="as-grid">
          <button type="button" className="as-action" onClick={onOpenMemory}>
            <Icon name="memory" size={18} />
            <div>
              <div className="as-action-label">Memory</div>
              <div className="as-action-sub">Facts &amp; provenance</div>
            </div>
          </button>
          <button type="button" className="as-action" onClick={onOpenSkills}>
            <Icon name="skills" size={18} />
            <div>
              <div className="as-action-label">Skills</div>
              <div className="as-action-sub">Guidance files</div>
            </div>
          </button>
          <button type="button" className="as-action" onClick={onOpenHandsFree}>
            <Icon name="hand" size={18} />
            <div>
              <div className="as-action-label">Gestures</div>
              <div className="as-action-sub">Camera poses</div>
            </div>
          </button>
          <button
            type="button"
            className="as-action"
            onClick={() => {
              void Promise.resolve(runAction?.({ type: "open_a11y_settings" }))
                .then((res) => {
                  if (res && res.ok === false) {
                    onNotify?.(res.summary || "Accessibility settings unavailable.");
                  } else {
                    onNotify?.("Opened Android Accessibility settings.");
                  }
                })
                .catch(() => onNotify?.("Could not open Android Accessibility settings."));
            }}
          >
            <Icon name="shield" size={18} />
            <div>
              <div className="as-action-label">App Control</div>
              <div className="as-action-sub">{appControlOn ? "Enabled" : "Turn on A11y"}</div>
            </div>
          </button>
        </div>
      </section>
    </div>
  );
}

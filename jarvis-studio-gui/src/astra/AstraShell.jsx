/* AstraShell.jsx — Independent ASTRA 5-tab mobile product shell.
 * Primary IA: HOME · CHAT · ACTIVITY · TOOLS · SETTINGS.
 * Desktop continues using HudApp.jsx so existing desktop workflows stay intact. */
import { useState, useCallback, useEffect, useMemo } from "react";
import "./astra.css";
import Icon from "../components/Icon";
import { useAndroidBack } from "../hooks/useAndroidBack";
import { sharedEventLog } from "../brain/eventLog";
import { sharedReminderStore } from "../brain/reminderStore";
import { companionMoodBridge } from "../brain/platform/phase3Bridge";
import { detectBlipEmotion } from "../components/blipState";
import { stripMarkdownForSpeech } from "../brain/formatting";
import "../brain/eventMirror";
import { runProactiveTick } from "../brain/proactiveScheduler";
import AstraHome from "./AstraHome";
import AstraActivity from "./AstraActivity";
import AstraTools from "./AstraTools";
import AstraSettings from "./AstraSettings";
import { ChatOverlay, MemoryOverlay, SkillsOverlay } from "../hud/HudPanels";
import { ASTRA_TABS } from "./astraTabs";

export default function AstraShell({
  status = "idle",
  activeTask,
  messages = [],
  recordings = {},
  allowedDirs = [],
  memory,
  onRemember,
  onForget,
  onSend,
  onStop,
  onReset,
  onUpload,
  runAction,
  onSaveDirs,
  onNotify,
  conversations = [],
  onNewChat,
  onOpenConversation,
  onDeleteConversation,
  onRefreshConversations,
  onClearConversations,
  sysInfo,
  appControlOn,
  pcConfig,
  pcState,
  onOpenSettings,
  onOpenHandsFree,
  onOpenRemote,
  onListen,
  conversationMode,
  onConversationMode,
  activeAgent,
  onPickAgent,
  onToggleAgents,
  waitingItems = [],
  onOpenWaiting,
  chatActivity = [],
  // Optional inline Settings sub-page opening helper
  onRunOnboarding,
}) {
  const [tab, setTab] = useState("home");
  const [toolsSection, setToolsSection] = useState("overview");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [prefill, setPrefill] = useState(null);
  const [missedChat, setMissedChat] = useState(false);
  const [nativeMood, setNativeMood] = useState(null);
  const [blipEmotion, setBlipEmotion] = useState(null);
  const [dataTick, setDataTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const bumpData = useCallback(() => {
    setNowMs(Date.now());
    setDataTick((t) => t + 1);
  }, []);

  // Reconcile native Android reminders once on shell mount (non-blocking).
  useEffect(() => {
    let active = true;
    void sharedReminderStore.reconcile().then(() => {
      if (active) bumpData();
    });
    return () => {
      active = false;
    };
  }, [bumpData]);

  // Track unread replies arriving while not on Chat tab.
  if (tab === "chat" && missedChat) setMissedChat(false);
  if (tab !== "chat" && !missedChat && (status === "thinking" || status === "working")) {
    setMissedChat(true);
  }
  const unreadChat =
    missedChat && status !== "thinking" && messages[messages.length - 1]?.role === "jarvis";

  // Contextual Blip emotion (operational state always wins inside AstraBlip).
  const lastReplyAt = messages.map((m) => m.role === "jarvis").lastIndexOf(true);
  const lastReply = lastReplyAt >= 0 ? messages[lastReplyAt] : null;
  const replyText = lastReply ? stripMarkdownForSpeech(lastReply.text || "").replace(/\s+/g, " ") : "";
  const lastReplyKey =
    lastReply && !lastReply.streaming
      ? lastReply.id || `${lastReplyAt}:${replyText.slice(0, 24)}`
      : null;

  useEffect(() => {
    if (!lastReplyKey) return undefined;
    const detected = detectBlipEmotion(replyText);
    if (!detected) return undefined;
    const show = setTimeout(() => setBlipEmotion(detected), 0);
    const hide = setTimeout(() => setBlipEmotion(null), 4500);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [lastReplyKey, replyText]);

  // Gentle foreground proactive tick when idle.
  const shownStatus = status === "idle" && activeTask ? "working" : status;
  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (shownStatus !== "idle") return;
      runProactiveTick({ stopped: false });
    }, 60_000);
    return () => clearInterval(id);
  }, [shownStatus]);

  // Poll native companion mood lightly for Blip expression.
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void companionMoodBridge.get().then((res) => {
        if (!cancelled && res?.ok && res.mood) setNativeMood(res.mood);
      });
    };
    poll();
    const id = setInterval(poll, 15_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // Android back button: close inner overlay -> return to Home tab.
  useAndroidBack(memoryOpen, () => setMemoryOpen(false));
  useAndroidBack(skillsOpen, () => setSkillsOpen(false));
  useAndroidBack(tab !== "home" && !memoryOpen && !skillsOpen, () => {
    if (tab === "tools" && toolsSection !== "overview") {
      setToolsSection("overview");
    } else {
      setTab("home");
    }
  });

  const navigate = useCallback((nextTab, section = "overview") => {
    setTab(nextTab);
    if (nextTab === "tools") setToolsSection(section);
  }, []);

  const askInChat = useCallback((text) => {
    const q = (text || "").trim();
    if (!q) return;
    setTab("chat");
    void onSend(q);
  }, [onSend]);

  const tryPromptInChat = useCallback((text) => {
    setPrefill((prev) => ({ text, n: (prev?.n ?? 0) + 1 }));
    setTab("chat");
  }, []);

  const pendingCount = waitingItems.length;
  const upcomingReminders = useMemo(() => {
    void dataTick;
    return sharedReminderStore.upcoming(nowMs, 3);
  }, [nowMs, dataTick]);

  const latestEvent = useMemo(() => {
    void dataTick;
    return sharedEventLog.list({ limit: 1 })[0] || null;
  }, [dataTick]);

  const agentMode = Boolean(sysInfo?.agent_mode);
  const blipStatus =
    shownStatus !== "idle"
      ? shownStatus
      : nativeMood === "processing"
        ? "working"
        : nativeMood === "thinking" || nativeMood === "listening"
          ? nativeMood
          : "idle";

  return (
    <div className="as-shell" data-astra-shell="v2">
      <main className={`as-body${tab === "chat" ? " as-body--chat" : ""}`}>
        {tab === "home" && (
          <AstraHome
            status={shownStatus}
            blipStatus={blipStatus}
            blipAttention={(unreadChat || nativeMood === "attention") && shownStatus === "idle"}
            blipEmotion={blipEmotion}
            activeTask={activeTask}
            messages={messages}
            sysInfo={sysInfo}
            waitingItems={waitingItems}
            upcomingReminders={upcomingReminders}
            latestEvent={latestEvent}
            onOpenWaiting={onOpenWaiting}
            onListen={onListen}
            onStop={onStop}
            onSend={askInChat}
            onNavigate={navigate}
            onOpenSettingsPage={(page) => onOpenSettings?.(page)}
          />
        )}

        {tab === "chat" && (
          <div className="as-chat-embed" aria-label="ASTRA Chat">
            <ChatOverlay
              open
              inline
              onClose={() => setTab("home")}
              status={status}
              messages={messages}
              onSend={onSend}
              onStop={onStop}
              onReset={onReset}
              onUpload={onUpload}
              runAction={runAction}
              onNotify={onNotify}
              conversations={conversations}
              onNewChat={onNewChat}
              onOpenConversation={onOpenConversation}
              onDeleteConversation={onDeleteConversation}
              onRefreshConversations={onRefreshConversations}
              onClearConversations={onClearConversations}
              prefill={prefill}
              onListen={onListen}
              conversationMode={conversationMode}
              onConversationMode={onConversationMode}
              agentMode={agentMode}
              activeAgent={activeAgent}
              pcPaired={Boolean(pcConfig?.host)}
              onPickAgent={onPickAgent}
              onToggleAgents={onToggleAgents}
              chatActivity={chatActivity}
            />
          </div>
        )}

        {tab === "activity" && (
          <AstraActivity
            waitingItems={waitingItems}
            onOpenWaiting={onOpenWaiting}
            onDataChanged={bumpData}
            dataTick={dataTick}
            onNavigate={navigate}
          />
        )}

        {tab === "tools" && (
          <AstraTools
            section={toolsSection}
            onSection={setToolsSection}
            sysInfo={sysInfo}
            appControlOn={appControlOn}
            runAction={runAction}
            onSendToChat={askInChat}
            onPrefillChat={tryPromptInChat}
            onOpenMemory={() => setMemoryOpen(true)}
            onOpenSkills={() => setSkillsOpen(true)}
            onOpenHandsFree={onOpenHandsFree}
            onOpenSettingsPage={(page) => onOpenSettings?.(page)}
            onNotify={onNotify}
            onDataChanged={bumpData}
            dataTick={dataTick}
          />
        )}

        {tab === "settings" && (
          <AstraSettings
            sysInfo={sysInfo}
            pcState={pcState}
            onOpenSettingsPage={(page) => onOpenSettings?.(page)}
            onOpenRemote={onOpenRemote}
            onOpenMemory={() => setMemoryOpen(true)}
            onOpenSkills={() => setSkillsOpen(true)}
            onRunOnboarding={onRunOnboarding}
          />
        )}
      </main>

      <nav className="as-nav" aria-label="ASTRA navigation">
        {ASTRA_TABS.map((t) => {
          const active = tab === t.id;
          const badge =
            t.id === "chat" && unreadChat
              ? "!"
              : t.id === "activity" && pendingCount > 0
                ? String(Math.min(pendingCount, 9))
                : null;
          return (
            <button
              key={t.id}
              type="button"
              className={`as-nav-btn${active ? " is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(t.id)}
            >
              <Icon name={t.icon} size={20} strokeWidth={active ? 2.1 : 1.7} />
              <span>{t.label}</span>
              {badge && <span className="as-nav-badge" aria-label={`${badge} pending`}>{badge}</span>}
            </button>
          );
        })}
      </nav>

      <MemoryOverlay
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        memory={memory}
        currentCount={messages.length}
        onRemember={onRemember}
        onForget={onForget}
        onOpenChat={() => {
          setMemoryOpen(false);
          setTab("chat");
        }}
        onOpenConversation={(id) => {
          onOpenConversation(id);
          setMemoryOpen(false);
          setTab("chat");
        }}
      />

      <SkillsOverlay
        open={skillsOpen}
        onClose={() => setSkillsOpen(false)}
        onOpenHandsFree={onOpenHandsFree}
        recordings={recordings}
        runAction={runAction}
        allowedDirs={allowedDirs}
        onSaveDirs={onSaveDirs}
      />
    </div>
  );
}

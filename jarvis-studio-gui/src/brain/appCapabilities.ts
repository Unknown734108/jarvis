/**
 * ASTRA Track 10 — Cross-App Capability Registry & Honest Unsupported Reporting.
 * Maps common Android apps to verified intent/API mechanisms so ASTRA never
 * promises unrestricted control over sandboxed third-party applications.
 */

export interface AppCapability {
  id: string;
  label: string;
  packages: string[];
  mechanism: "intent" | "notification_reply" | "accessibility_guided" | "direct_api";
  supportedActions: string[];
  requiresConfirmation: string[];
  limitations: string;
}

export const APP_CAPABILITIES: readonly AppCapability[] = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    packages: ["com.whatsapp", "com.whatsapp.w4b"],
    mechanism: "notification_reply",
    supportedActions: ["open", "reply_notification", "share_draft"],
    requiresConfirmation: ["reply_notification", "share_draft"],
    limitations: "Final send for new messages stays under user control; no silent background messaging.",
  },
  {
    id: "messages",
    label: "SMS / Messages",
    packages: ["com.google.android.apps.messaging", "com.samsung.android.messaging"],
    mechanism: "intent",
    supportedActions: ["open", "compose_sms", "send_sms_with_permission"],
    requiresConfirmation: ["send_sms_with_permission"],
    limitations: "Direct send requires SEND_SMS permission and user confirmation.",
  },
  {
    id: "phone",
    label: "Phone / Dialer",
    packages: ["com.samsung.android.dialer", "com.google.android.dialer"],
    mechanism: "direct_api",
    supportedActions: ["open", "dial_prefill", "call_status"],
    requiresConfirmation: ["dial_prefill"],
    limitations: "Autonomous AI voice calling is intentionally deferred to Phase 4.",
  },
  {
    id: "clock",
    label: "Clock & Timers",
    packages: ["com.sec.android.app.clockpackage", "com.google.android.deskclock"],
    mechanism: "intent",
    supportedActions: ["set_alarm", "set_timer", "show_alarms"],
    requiresConfirmation: [],
    limitations: "Delegates to the device Clock app via AlarmClock intents.",
  },
  {
    id: "calendar",
    label: "Calendar",
    packages: ["com.samsung.android.calendar", "com.google.android.calendar"],
    mechanism: "direct_api",
    supportedActions: ["read_agenda", "create_event"],
    requiresConfirmation: ["create_event"],
    limitations: "Requires calendar permission or falls back to ACTION_INSERT picker.",
  },
  {
    id: "spotify",
    label: "Spotify",
    packages: ["com.spotify.music"],
    mechanism: "intent",
    supportedActions: ["open", "media_play_pause", "media_next", "media_previous"],
    requiresConfirmation: [],
    limitations: "Playback transport uses standard Android media session controls.",
  },
  {
    id: "maps",
    label: "Google Maps",
    packages: ["com.google.android.apps.maps"],
    mechanism: "intent",
    supportedActions: ["open", "navigate", "search_place"],
    requiresConfirmation: [],
    limitations: "Launches navigation via geo:/google.navigation intents.",
  },
  {
    id: "camera",
    label: "Camera",
    packages: ["com.sec.android.app.camera", "com.google.android.GoogleCamera"],
    mechanism: "intent",
    supportedActions: ["open"],
    requiresConfirmation: [],
    limitations: "Never runs hidden in the background; active gestures show a foreground notification.",
  },
  {
    id: "settings",
    label: "Android Settings",
    packages: ["com.android.settings"],
    mechanism: "intent",
    supportedActions: ["open_settings", "flashlight", "volume", "dnd", "brightness", "auto_rotate"],
    requiresConfirmation: ["dnd"],
    limitations: "Protected OS settings open the relevant system screen for manual toggling.",
  },
];

export function lookupAppCapability(query: string): {
  supported: boolean;
  capability?: AppCapability;
  message: string;
} {
  const q = (query ?? "").trim().toLowerCase();
  const hit = APP_CAPABILITIES.find(
    (c) =>
      c.id === q ||
      c.label.toLowerCase().includes(q) ||
      c.packages.some((p) => p.toLowerCase() === q),
  );
  if (!hit) {
    return {
      supported: false,
      message: `"${query}" has no registered cross-app integration. ASTRA can still attempt to launch it by app name if installed.`,
    };
  }
  return {
    supported: true,
    capability: hit,
    message: `${hit.label} supports: ${hit.supportedActions.join(", ")} (${hit.mechanism}). ${hit.limitations}`,
  };
}

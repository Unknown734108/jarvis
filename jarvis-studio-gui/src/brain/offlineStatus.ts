/**
 * Honest connectivity and degraded-mode status for ASTRA.
 * Never reports cloud providers ready when offline mode is active, the device
 * is offline, keys are missing, or every configured route is resting on 429.
 */

import type { BrainConfig } from "./config";
import * as quota from "./quota";

export type ConnectivityState = "online" | "degraded" | "offline";

export interface OfflineStatusReport {
  state: ConnectivityState;
  networkOnline: boolean;
  offlineOnly: boolean;
  configuredProviders: string[];
  benchedRouteCount: number;
  cloudAvailable: boolean;
  localCapabilities: string[];
  summary: string;
}

export function computeOfflineStatus(
  cfg?: Partial<BrainConfig> | null,
  networkOnline: boolean = typeof navigator !== "undefined" ? navigator.onLine !== false : true,
  benchedRouteCount: number = quota.snapshot().benched?.length ?? 0,
): OfflineStatusReport {
  const offlineOnly = Boolean(cfg?.offlineOnly);
  const keys = cfg?.keys ?? {};
  const configuredProviders: string[] = [];
  if (cfg?.vertexServiceAccountJson?.trim()) configuredProviders.push("vertex");
  if (keys.gemini?.length) configuredProviders.push("gemini");
  if (keys.groq?.length) configuredProviders.push("groq");
  if (keys.openrouter?.length) configuredProviders.push("openrouter");
  if (keys.mistral?.length) configuredProviders.push("mistral");
  if (keys.nvidia?.length) configuredProviders.push("nvidia");

  const localCapabilities = [
    "time & date",
    "arithmetic",
    "flashlight, volume & media",
    "app launch",
    "memory & conversation history",
    "safety audit & emergency STOP",
    "offline wake word (Hey ASTRA)",
  ];

  if (offlineOnly) {
    return {
      state: "offline",
      networkOnline,
      offlineOnly: true,
      configuredProviders,
      benchedRouteCount,
      cloudAvailable: false,
      localCapabilities,
      summary: "Offline-only mode active. Cloud LLMs, STT, and ElevenLabs are disabled.",
    };
  }

  if (!networkOnline) {
    return {
      state: "offline",
      networkOnline: false,
      offlineOnly: false,
      configuredProviders,
      benchedRouteCount,
      cloudAvailable: false,
      localCapabilities,
      summary: "No network connection. Using local commands, cached memory, and device TTS only.",
    };
  }

  if (configuredProviders.length === 0) {
    return {
      state: "degraded",
      networkOnline: true,
      offlineOnly: false,
      configuredProviders,
      benchedRouteCount,
      cloudAvailable: false,
      localCapabilities,
      summary: "Online, but no cloud AI provider keys are configured. Running local commands only.",
    };
  }

  if (benchedRouteCount > 0) {
    return {
      state: "degraded",
      networkOnline: true,
      offlineOnly: false,
      configuredProviders,
      benchedRouteCount,
      cloudAvailable: true,
      localCapabilities,
      summary: `Online with ${configuredProviders.length} provider(s), ${benchedRouteCount} route(s) resting after rate limits.`,
    };
  }

  return {
    state: "online",
    networkOnline: true,
    offlineOnly: false,
    configuredProviders,
    benchedRouteCount,
    cloudAvailable: true,
    localCapabilities,
    summary: `Online · ${configuredProviders.length} cloud provider(s) ready.`,
  };
}

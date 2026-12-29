# ASTRA — Release, Build, Testing & Roadmap Guide

**Date:** 2026-12-29  
**Branch:** `astra/phase1-4-engineering`  
**Baseline Tag:** `astra-phase0-audit-baseline-2026-12-06` (`04da6e0`)  
**Target Device:** Samsung Galaxy A33 5G (`SM-A336E`), Android 16 / One UI 8 (`minSdk = 24`, `compileSdk = 36`, `targetSdk = 36`)

---

## 1. What Was Built in This Mission

| Capability | Files | Highlights |
|---|---|---|
| **Reference Audit (16 repos)** | [ASTRA-REFERENCE-AUDIT.md](ASTRA-REFERENCE-AUDIT.md) | Verified licenses, trees, and key source files; permanently rejected `TEN-framework` (mobile-host license ban) and `immich` (AGPL-3.0 / scope) |
| **Unified Architecture** | [ASTRA-ARCHITECTURE.md](ASTRA-ARCHITECTURE.md) | Mermaid component & latency diagrams, memory architecture, Direct Connect design, security & wake-phrase policy |
| **Zero-LLM Local Router** | `src/brain/localRouter.ts` + `.test.ts` | `<50ms` local handling for emergency STOP, time, date, safe recursive-descent arithmetic (no `eval`), call state, device actions, and app launches — all routed through `tools/dispatch.ts` |
| **Safety, Redaction & Audit Log** | `src/brain/safety.ts` + `.test.ts` | Explicit `AUTO` / `CONFIRM` / `DENIED` tiers, secret/OTP/card redactor, bounded 200-entry redacted audit log |
| **Latency Telemetry** | `src/brain/latency.ts` + `.test.ts` | Rolling ring buffer with P50/P95/max, budget tracking, and local-vs-cloud hit rate |
| **Usage & Budget Guardrails** | `src/brain/usageTracker.ts` + `.test.ts` | Per-provider daily request, estimated token, and ElevenLabs character tracking with enforceable limits |
| **Personality Engine** | `src/brain/personality.ts` + `.test.ts` | Configurable `ASTRA` / `JARVIS` identity and `witty` / `professional` / `concise` / `companion` modes with strict accuracy-over-style guardrail |
| **ElevenLabs Voice Provider** | `src/brain/providers/elevenlabs.ts` + `.test.ts` | `eleven_flash_v2_5` low-latency synthesis, `xi-api-key` header only, Keystore secret `elevenlabsKey` (`configSecrets.ts`), daily budget check, timeout/abort safety |
| **Structured Long-Term Memory** | `src/brain/memory/structured.ts` + `.test.ts` | Typed categories (`preference`, `fact`, `person`, `project`, `decision`, `app_quirk`, `habit`, `procedure`), provenance, reinforcement ranking, expiration, secret rejection, App Quirks Ledger |
| **Wake-Phrase Identity** | `src/brain/platform/wakeword.ts` + `.test.ts` | Configurable `"jarvis"` (default), `"astra"`, or `"both"` transcript verification; keeps bundled `hey_jarvis.onnx` intact until a custom `hey_astra.onnx` is trained |
| **ASTRA Direct Connect** | `DirectConnectCore.kt`, `DirectConnectManager.kt`, `DirectConnectCoreTest.kt`, `DirectActions.kt`, `PhonePlugin.kt`, Rust plugin (`build.rs`, `models.rs`, `commands.rs`, `mobile.rs`, `desktop.rs`, `lib.rs`, `permissions/default.toml`), `directConnect.ts` + `.test.ts`, `registry.ts`, `dispatch.ts` | Same-device call awareness (`TelephonyCallback` API 31+ / `PhoneStateListener` fallback), privacy-masked call history, Android 16 permission capability matrix, Telecom-verified outgoing calls (adapted from OpenDroid, Apache-2.0), user-confirmed answer/reject |

---

## 2. Building & Installing the Android APK

Prerequisites:
- Node.js 20+ (`npm ci` inside `jarvis-studio-gui/`)
- Rust stable with `aarch64-linux-android` target (`rustup target add aarch64-linux-android`)
- Android SDK (`platforms;android-36`, `build-tools;35.0.0`) + NDK r27d (`27.3.13750724`)
- Java 17–21

Build commands (from `jarvis-studio-gui/`):

```bash
export ANDROID_HOME=/opt/android-sdk
export NDK_HOME=/opt/android-sdk/ndk/27.3.13750724
npx tauri android build --debug --apk --target aarch64
```

Output APK path:
```
jarvis-studio-gui/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

Install on Samsung Galaxy A33 5G (`SM-A336E`) via USB/wireless debugging:

```bash
adb install -r jarvis-studio-gui/src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
adb shell am start -n com.jarvis.app/.MainActivity
```

> **Important:** Do **not** run `adb shell am force-stop com.jarvis.app` — Android disables the AccessibilityService until manually re-enabled. Use `adb install -r` or `adb shell am start`.

---

## 3. API Keys & Configuration

- All keys stay out of source control, APKs, and WebView `localStorage`. On Android they are stored inside **Android Keystore** via `SecureSecretStore.kt`:
  - **Google Gemini:** `geminiKey` (or Vertex service account JSON `vertexSaJson`)
  - **Groq:** `groqKey` (fast inference + Whisper Large v3 STT)
  - **ElevenLabs:** `elevenlabsKey` (optional high-quality TTS; falls back to WebView/Android speech synthesis when unset or rate-limited)
  - **Optional fallback / search:** `openrouterKey`, `mistralKey`, `nvidiaKey`, `tavilyKey`
- In the build VM, none of `GEMINI_API_KEY`, `GROQ_API_KEY`, or `ELEVENLABS_API_KEY` were set in environment — live cloud API replay tests remain skipped by design.

---

## 4. Direct Connect Permissions (Android 16 / One UI 8)

All calling permissions are **optional and requested only on demand**:
- `READ_PHONE_STATE` — enables call-state detection and Telecom verification of outgoing calls (`TelecomManager.isInCall`).
- `ANSWER_PHONE_CALLS` — enables user-confirmed answer/reject actions (`acceptRingingCall` / `endCall`).
- `READ_CONTACTS` — resolves incoming/outgoing caller names locally.
- `CALL_PHONE` — places direct outgoing calls; without it, ASTRA falls back to `ACTION_DIAL` and honestly reports `dial_only`.
- Note: Android 9+ restricts incoming phone number delivery without `READ_CALL_LOG` or default-dialer role. ASTRA reports this honestly in the `capabilities` matrix and **never claims access to private call audio**.

---

## 5. Verification Status Matrix

| Area | Status | Notes |
|---|---|---|
| TypeScript check (`tsc --noEmit`) | **Verified (0 errors)** | Passed under strict `set -euo pipefail` |
| ESLint (`npm run lint`) | **Verified (0 problems)** | 0 errors, 0 warnings |
| Ecosystem contract fixtures (`1.0.0`) | **Verified (10/10)** | `npm run test:contracts` |
| Foundation release gate tests | **Verified (3/3)** | `npm run test:release-gate` |
| Vitest unit test suite | **Verified (758 passed / 9 skipped)** | 74 passed files, 1 skipped live-API file (+28 new ASTRA tests vs 730 baseline) |
| Production web bundle (`vite build`) | **Verified (exit 0)** | Built cleanly with final `routeLocally` + Direct Connect changes |
| Rust `aarch64-linux-android` library | **Verified (compiled)** | `libjarvis_studio_gui_lib.so` (175 MB debug) built with NDK r27d including `call_action`; `permissions/autogenerated/commands/call_action.toml` updated |
| Kotlin `DirectConnectCoreTest` & final APK assembly | **Blocked by external network rate limit** | Gradle received HTTP 429 Too Many Requests from `repo.maven.apache.org` (and HTTP 403 from Google Maven mirror) when fetching `kotlin-gradle-plugin:2.0.21` |
| Live Gemini / Groq / ElevenLabs calls | **Not yet verified** | API keys unset in this build VM |
| Physical-device verification (`SM-A336E`) | **Not yet verified** | No physical Android phone attached to remote VM |
| Offline `"Hey Astra"` ONNX wake model | **Not yet implemented** | Bundled offline model is `hey_jarvis.onnx`; `"Hey Astra"` currently operates at transcript-verification level |

---

## 6. Known Limitations & Next Roadmap Milestones

1. **Train & bundle `hey_astra.onnx`** via openWakeWord training pipeline so `"Hey Astra"` triggers completely offline on-device without depending on `hey_jarvis.onnx`.
2. **Physical Galaxy A33 5G (`SM-A336E`) validation:** benchmark cold start, One UI 8 battery optimization survival, background wake-word latency, Telecom call-state callbacks, and thermal behavior.
3. **UI Settings & Controls wiring:** expose ElevenLabs voice picker, Personality mode selector, Usage/Budget meters, Structured Memory browser, Action Audit Log viewer, and Direct Connect live status card in React Settings/HUD.
4. **Native audio playback for ElevenLabs Blob:** route synthesized MP3 cleanly through an interruptible `Audio` player with fallback to `window.speechSynthesis` on failure or STOP.
5. **Streaming LLM-to-TTS pipeline:** stream sentence chunks directly into TTS once API keys are configured and measured on device.
6. **Selective upstream port:** evaluate specific bug fixes from `AnaaySampat/jarvis` v3.2.0 (`5f71780` body deadline, `ea91b68` accessibility prompt gate, `1f8e07d` OpenClaw fixes).

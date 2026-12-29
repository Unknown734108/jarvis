# ASTRA — Reference Repository Audit (All 16 Repositories)

**Audit Date:** 2026-12-29  
**Baseline Fork Commit:** `04da6e0` (tag: `astra-phase0-audit-baseline-2026-12-06`)  
**Target License Compatibility:** MIT (existing repository license)  
**Method:** Live GitHub REST API inspection (`gh api`) of metadata, `LICENSE` texts, default-branch trees, and targeted source-file reviews. No blind merges; no license violations.

---

## Classification Key

| Code | Meaning |
|---|---|
| **A** | Directly reusable (compatible license, minimal adaptation) |
| **B** | Reusable after modification / clean-room adaptation with attribution |
| **C** | Architecture or design inspiration only (no source code copied — copyleft, unlicensed, or incompatible stack) |
| **D** | Useful as an independent optional integration |
| **E** | Rejected (license blocker, out of scope, or inferior to existing ASTRA baseline) |

---

## Summary Comparison Matrix

| # | Repository | Stars | Language | License (verified) | Last Push | Archived | Class | Verdict |
|---|---|---:|---|---|---|---|---|---|
| 1 | `Unknown734108/jarvis` | 0 | TS / Kotlin / Rust | MIT | 2026-12-06 | No | **Base** | Active ASTRA foundation (`jarvis-studio-gui` v2.5.5, `com.jarvis.app`, plugin `com.jarvis.phone`) |
| 2 | `AnaaySampat/jarvis` | 112 | TypeScript | MIT | 2026-12-27 | No | **B** | Upstream moved ahead to v3.2.0 (`cab2689`); selectively evaluate/port targeted fixes (deadlines, OpenClaw bug fixes, accessibility settings gating) |
| 3 | `judejulius/jarvis` | 93 | Kotlin | GPL-3.0 | 2026-12-21 | No | **C** | Strong copyleft — inspiration only: `FastCommandRouter`, `SensitiveFilter`, `AppTips` |
| 4 | `open-jarvis/OpenJarvis` | 24,736 | Python / Rust / TS | Apache-2.0 | 2026-12-29 | No | **C** | Heavy Python/desktop stack; borrow architectural patterns from `loop_guard.rs`, `native_react.rs`, and `multi_model_router.py` |
| 5 | `jaypal1046/Orbital` | 0 | Kotlin | MIT | 2026-12-25 | No | **B** | Clean typed memory (`HindsightContracts.kt`), `AppQuirksLedger.kt`, and `AccessibilityNodeRanker.kt` — adapt concepts cleanly to ASTRA's TS/Kotlin stack |
| 6 | `JMAN730/opendroid` | 1,387 | Kotlin | Apache-2.0 (custom header notice) | 2026-12-29 | No | **B** | High-value Telecom verification pattern: `CallFlowVerifier.kt` + `CallFlowExecutor.kt`, plus `ActionRisk.kt` / `TargetAppGuard.kt` |
| 7 | `sannabotdev/sannabotapp` | 65 | TypeScript (RN) | **None** (all rights reserved) | 2026-03-27 | No | **C** | No license file — **do not copy code**. Idea inspiration only: accessibility hint memory & headless notification task separation |
| 8 | `lpnovi/Orbit-Assistant` | 18 | Java | MPL-2.0 | 2026-12-29 | No | **C** | File-level copyleft; clean-room inspiration for zero-LLM `LocalCommandRouter`, `OrbitVoiceInteractionService`, and conditional routine branching |
| 9 | `atj393/automatist-android` | 25 | Kotlin | Apache-2.0 | 2026-10-23 | No | **B / C** | Clean `TransformProviderRouter`, `KeystoreSecureStorage`, and `ScheduleManager` patterns; verify against existing `SecureSecretStore.kt` & `RoutineAlarms.kt` |
| 10 | `razvan-eduard/VoxApps` | 2 | Kotlin | GPL-3.0 | 2026-12-26 | No | **C** | Strong copyleft — inspiration only: openWakeWord/Whisper/PP-OCR sync workflow ideas and doc-reading patterns |
| 11 | `rogelioRuiz/capacitor-mobile-claw` | 13 | TypeScript | MIT | 2026-06-22 | No | **C** | Capacitor + embedded Node.js worker doesn't fit Tauri/Kotlin Android; borrow `resource-quotas.ts` guardrail concept |
| 12 | `bytedance/UI-TARS` | 11,713 | Python | Apache-2.0 | 2026-01-27 | **Yes** | **C** | Archived; heavy VLM server not viable on Galaxy A33. Inspiration only for normalized visual-grounding coordinates |
| 13 | `Fosowl/agenticSeek` | 27,781 | Python | GPL-3.0 | 2026-12-24 | No | **C** | Strong copyleft + Docker/desktop Python stack; inspiration only for multi-agent router UX |
| 14 | `google-ai-edge/mediapipe` | 38,432 | C++ | Apache-2.0 | 2026-12-25 | No | **A / D** | **Already integrated** (`com.google.mediapipe:tasks-vision:1.0.0`, `gesture_recognizer.task`, R8/Flogger consumer rules) |
| 15 | `immich-app/immich` | 124,728 | TypeScript | AGPL-3.0 | 2026-12-29 | No | **E** | **Rejected** — AGPL-3.0 copyleft; self-hosted photo server remains out of ASTRA scope; no concrete mobile assistant gain |
| 16 | `TEN-framework/ten-framework` | 11,294 | Python / C++ | **Custom Apache-2.0 w/ mobile ban** | 2026-12-29 | No | **E** | **Rejected (hard license blocker)** — `LICENSE` §1 explicitly forbids hosting or deploying on end-user mobile terminal devices |

---

## Detailed Evaluations & Reuse Ledger

### Accepted / Adapted Components

#### 1. `JMAN730/opendroid` — Call Flow Verification Pattern (Class B, Apache-2.0)
- **Exact files inspected:**
  - `app/src/main/java/com/opendroid/ai/accessibility/CallFlowVerifier.kt`
  - `app/src/main/java/com/opendroid/ai/actions/CallFlowExecutor.kt`
- **What ASTRA gains:** Replaces blind `startActivity(ACTION_CALL)` success reporting in `DirectActions.kt` with real `TelecomManager.isInCall` verification (4,000 ms timeout, 250 ms poll, guarded by `READ_PHONE_STATE` and `SecurityException` handling, plus `wasAlreadyInProgress` guard so an existing call cannot fake success for a new call).
- **License compatibility:** Apache-2.0 is compatible with MIT when copyright/attribution notices are preserved.
- **Security implications:** Fails closed when `READ_PHONE_STATE` is denied — returns `"dial_only"` / `"unverified"` instead of falsely claiming a call started.
- **Maintenance implications:** Minimal (~35 lines in `DirectActions.kt` / `DirectConnectCore.kt`), zero new dependencies.

#### 2. `jaypal1046/Orbital` — Typed Memory & App Quirks Ledger (Class B, MIT)
- **Exact files inspected:**
  - `app/src/main/java/com/orbital/memory/hindsight/HindsightContracts.kt`
  - `app/src/main/java/com/orbital/memory/quirks/AppQuirksLedger.kt`
- **What ASTRA gains:** Typed memory categories (`preference`, `fact`, `person`, `project`, `decision`, `app_quirk`, `habit`, `procedure`), reinforcement counts, confidence scores, provenance, last-accessed timestamps, and a dedicated App Quirks Ledger so automation workarounds persist across sessions.
- **License compatibility:** MIT — fully compatible with ASTRA's MIT license.
- **Security implications:** Paired with ASTRA's secret-redaction filter so API keys, OTPs, and passwords are never persisted into structured memory.
- **Maintenance implications:** Implemented cleanly in `src/brain/memory/structured.ts` with full backwards compatibility with `PersistentStore`'s existing `facts: string[]`.

#### 3. `AnaaySampat/jarvis` — Upstream v3.2.0 Reference (Class B, MIT)
- **Notable upstream commits observed (after fork point `04da6e0`):**
  - `5f71780` — Hold every request's deadline until its whole body is in
  - `ea91b68` — Open Accessibility settings only when JARVIS lacks access
  - `1f8e07d` — Bug fixes from OpenClaw comparison + preserving chats on switch
  - `5511991` — Cloud review bug fixes
  - `89239ee` — Consolidating duplicated rules into Rust core
- **Integration plan:** Keep fork features intact; selectively backport targeted bug fixes in future PRs rather than rebasing blindly over ASTRA's custom changes.

#### 4. `google-ai-edge/mediapipe` — Vision & Gesture Runtime (Class A/D, Apache-2.0)
- **Already present in ASTRA:** `com.google.mediapipe:tasks-vision:1.0.0`, `assets/gesture_recognizer.task`, `GestureCameraService.kt`, `GestureRecognition.kt`, plus R8 protobuf-lite & Flogger keep rules verified on physical Android 16 hardware (SM-E156B).
- **Future optional extension:** On-device ML Kit / MediaPipe object detection or OCR only when needed and benchmarked for thermal/memory impact on SM-A336E.

#### 5. Inspiration-Only References (Class C — Zero Source Copied)
- **`lpnovi/Orbit-Assistant` (MPL-2.0):** Clean-room inspiration for `src/brain/localRouter.ts` (zero-LLM instant local command routing for time, date, math, flashlight, DND, volume, media, app launch, call state).
- **`judejulius/jarvis` (GPL-3.0):** Clean-room inspiration for `SensitiveFilter` (redacting secrets/OTPs/cards before saving memories) and fast-path command routing.
- **`sannabotdev/sannabotapp` (Unlicensed):** Architectural confirmation of headless accessibility/notification separation — ASTRA already implements this natively via `OperatorCore.kt` and `JarvisNotificationListener.kt`.
- **`open-jarvis/OpenJarvis` (Apache-2.0):** Architectural inspiration for loop guards, bounded retries, and multi-model routing.
- **`rogelioRuiz/capacitor-mobile-claw` (MIT):** Inspiration for resource/usage quota guardrails (`src/brain/usageTracker.ts`).
- **`atj393/automatist-android` (Apache-2.0):** Confirms ASTRA's existing `SecureSecretStore.kt` Keystore encryption and `RoutineAlarms.kt` exact-alarm scheduling patterns.
- **`razvan-eduard/VoxApps` (GPL-3.0):** Reference idea for future openWakeWord/Whisper asset automation workflows (CI-level, no code copied).
- **`bytedance/UI-TARS` (Apache-2.0, archived):** Reference idea for normalized `[0, 1000]` screen grounding coordinates if a multimodal vision planner is added later.
- **`Fosowl/agenticSeek` (GPL-3.0):** Reference idea for specialized agent handoff UX; rejected as a runtime dependency due to GPL-3.0 and Python/Docker requirements.

### Explicitly Rejected References (Class E)

#### `TEN-framework/ten-framework` — Hard License Blocker
Quoted verbatim from `TEN-framework/ten-framework/LICENSE`:
> "1. You may not (i) host the TEN Framework or the Derivative Works on any End User devices, including but not limited to any mobile terminal devices or (ii) Deploy the TEN Framework in a way that competes with Agora's offerings..."

Because ASTRA runs directly on end-user Android smartphones (Galaxy A33 5G / Android 16), integrating or hosting TEN Framework on-device is **prohibited by its license**. Rejected permanently.

#### `immich-app/immich` — Scope & License Mismatch
- AGPL-3.0 strong network copyleft.
- Full self-hosted photo/video server stack (NestJS/Postgres/Redis/ML containers) has no justified role in a local-first, voice-first Android assistant. Re-evaluation confirms **Rejected**.

---

## Attribution

- Telecom call-start verification logic in `DirectActions.kt` adapts the verification boundary design from **OpenDroid** (`JMAN730/opendroid`), licensed under Apache License 2.0.
- Structured typed memory schema & App Quirks Ledger design in `src/brain/memory/structured.ts` draws from **Orbital** (`jaypal1046/Orbital`), licensed under MIT License.
- Existing `jarvis-studio-gui` foundation derives from **JARVIS** (`AnaaySampat/jarvis`), licensed under MIT License.

# ASTRA — Unified Architecture & Engineering Design

**Date:** 2026-12-29  
**Target Device:** Samsung Galaxy A33 5G (`SM-A336E`), Android 16 / One UI 8 (`minSdk = 24`, `compileSdk = 36`, `targetSdk = 36`)  
**Existing Foundation Preserved:** Tauri 2 + React/TypeScript (`jarvis-studio-gui`) + Rust shell (`src-tauri`) + Native Kotlin Android Plugin (`com.jarvis.phone`, app id `com.jarvis.app`)

---

## 1. Guiding Architectural Invariants

ASTRA builds **on top of** the verified JARVIS v2.5.5 four-layer architecture without violating its load-bearing rules:

1. **One dispatch chokepoint:** `tools/registry.ts` advertises tools; `tools/dispatch.ts` executes them.
2. **One native bridge:** Kotlin `PhonePlugin.kt` → Rust `tauri-plugin-phone` → `invoke("plugin:phone|<name>")` in `src/brain/platform/index.ts`.
3. **Truthful execution:** Never claim a tool, call, message, or memory write succeeded unless the underlying Android/storage return value confirms it.
4. **Monotonic `seq` polling for native → JS signals:** Avoid Tauri event/Channel bridge drops during WebView reloads.
5. **Native background autonomy:** `OperatorCore.kt`, `WakeWordService.kt`, `AutonomySupervisorService.kt`, `RoutineAlarms.kt`, and `DirectConnectManager.kt` run natively so backgrounded tasks never stall on a paused WebView.
6. **Keystore-only secrets:** All API keys (Gemini, Groq, Vertex SA JSON, OpenRouter, Mistral, NVIDIA, Tavily, **ElevenLabs**) reside exclusively in Android Keystore via `SecureSecretStore.kt`, never in WebView `localStorage`, APKs, or Git.

---

## 2. High-Level Component Architecture

```mermaid
flowchart TD
    User["User (Voice / Touch / Incoming Call)"]
    Wake["WakeWordService (openWakeWord ONNX + Pre-Roll)"]
    UI["React HUD / Settings / Memory / Direct Connect UI"]

    subgraph Brain["ASTRA Core (TypeScript in-app brain)"]
        LocalRouter["LocalCommandRouter (<50ms Zero-LLM)"]
        Safety["Safety & Risk Guard (AUTO / CONFIRM / DENIED + Audit Log)"]
        Personality["Personality Engine (ASTRA / JARVIS modes)"]
        Latency["Latency Telemetry (P50 / P95 / P99 ring buffer)"]
        Usage["Usage & Cost Guardrails (per-provider quotas/limits)"]
        TurnLoop["Turn Loop & Model Router (routes.ts / ask.ts / quota.ts)"]
        Dispatch["Single Tool Dispatcher (tools/dispatch.ts)"]
        Memory["Memory Engine: Keyword + Vector + Structured + App Quirks + Procedures"]
        DC_TS["Direct Connect Facade (directConnect.ts)"]
    end

    subgraph Providers["AI & Voice Providers"]
        Gemini["Google Gemini / Vertex AI (Reasoning, Vision, Grounding)"]
        Groq["Groq (Fast Inference + Whisper v3 STT)"]
        Eleven["ElevenLabs (eleven_flash_v2_5 TTS + fallback)"]
        WebTTS["Android / WebView TTS Fallback"]
    end

    subgraph Native["Native Android Layer (com.jarvis.phone)"]
        Bridge["PhonePlugin.kt + Rust tauri-plugin-phone"]
        Operator["OperatorCore.kt + JarvisAccessibilityService"]
        DirectAct["DirectActions.kt (Telecom-verified calls, SMS, Torch, DND, Media)"]
        DC_Native["DirectConnectManager.kt + DirectConnectCore.kt"]
        Notif["JarvisNotificationListener.kt + RoutineAlarms.kt"]
        Vision["GestureCameraService.kt (MediaPipe Tasks Vision)"]
        Store["SecureSecretStore.kt (Android Keystore) + AutonomyTaskStore (Room)"]
    end

    User --> Wake
    User --> UI
    Wake --> LocalRouter
    UI --> LocalRouter
    LocalRouter -->|"Local hit (<50ms)"| Safety
    LocalRouter -->|"Complex / natural"| TurnLoop
    TurnLoop --> Personality
    TurnLoop --> Memory
    TurnLoop --> Usage
    TurnLoop --> Latency
    TurnLoop --> Gemini
    TurnLoop --> Groq
    TurnLoop --> Dispatch
    Safety --> Dispatch
    Dispatch --> Bridge
    DC_TS --> Bridge
    Bridge --> Operator
    Bridge --> DirectAct
    Bridge --> DC_Native
    Bridge --> Notif
    Bridge --> Vision
    Bridge --> Store
    TurnLoop --> Eleven
    Eleven -->|"Timeout / No key"| WebTTS
```

---

## 3. Interaction & Latency Data Flow

```mermaid
sequenceDiagram
    participant U as User
    participant W as WakeWordService
    participant LR as LocalCommandRouter
    participant S as Safety Guard
    participant D as tools/dispatch.ts
    participant LLM as Groq / Gemini Router
    participant TTS as ElevenLabs / WebView TTS

    U->>W: "Hey Astra" / "Hey Jarvis" + command
    W->>LR: Verified transcript (monotonic seq poll)
    alt Emergency STOP
        LR-->>TTS: Cancel speech & active tasks immediately (<50ms)
    else Local zero-LLM command (time, math, torch, DND, volume, media, open app, call state)
        LR->>S: Classify (AUTO / CONFIRM / DENIED)
        S->>D: Execute through single dispatcher
        D-->>TTS: Confirmed Android result (~50–400ms)
    else Complex or conversational query
        LR->>LLM: Route by task class (fast / mid / flagship) + memory + personality
        LLM-->>S: Tool call(s) or answer
        S->>D: Execute verified actions
        D-->>LLM: Grounded tool results
        LLM-->>TTS: Streamed/concise response (fallback to WebView TTS if ElevenLabs unavailable)
    end
```

### Latency Budgets & Telemetry (`src/brain/latency.ts`)
- `wake_to_ack`: target < 1,000 ms (native beep/haptic cue fires immediately in `WakeWordService`).
- `local_route`: target < 50 ms (zero network calls).
- `stt`: target < 1,000 ms (Groq Whisper Large v3 primary, Vertex Chirp fallback).
- `llm_first`: target < 2,000 ms (hedged route ladder + `fastFirst()` demoting >8s average routes).
- `tts_start`: target < 800 ms (ElevenLabs `eleven_flash_v2_5` with immediate timeout fallback to on-device `speechSynthesis`).

---

## 4. Memory Architecture (`src/brain/memory/`)

ASTRA preserves its three existing stores and adds a **fourth structured typed layer** (`structured.ts`) without breaking any existing API or desktop sync format:

1. **Keyword Fact Store (`store.ts`):** Fast `string[]` facts synced with PC over Tailscale, tombstones for deletions.
2. **Semantic Vector Store (`vectorStore.ts`):** Embedding-backed recall when Vertex credentials are configured.
3. **Procedural Learning (`proceduralLearning.ts` / `playbooks.ts`):** Verified multi-step workflows.
4. **Structured Typed Memory & App Quirks (`structured.ts`):**
   - Categories: `preference`, `fact`, `person`, `project`, `decision`, `app_quirk`, `habit`, `procedure`.
   - Metadata: `id`, `category`, `contextKey`, `content`, `source`, `confidence`, `reinforcementCount`, `tags`, `createdAt`, `updatedAt`, `lastAccessedAt`, optional `expiresAt`.
   - Operations: `upsert`, `update`, `correct`, `remove`, `list`, `search` (weighted keyword + recency + confidence + reinforcement), `recordAppQuirk`, `quirksForPackage`, `exportJson`, `clearAll`.
   - **Privacy Filter:** Redacts/blocks secrets (API keys, Bearer tokens, passwords, OTPs, card-like digits) before persistence.

---

## 5. ASTRA Direct Connect — Same-Device Calling Design

Consistent with the historical audit and Android 16 / One UI 8 platform constraints:

- **Scope:** Same-device cellular call awareness, caller identification, permitted answer/reject controls, and Telecom-verified outgoing calls. **No claim of private call audio access or unrestricted VoIP interception.** Separate from any future internet-based AI calling.
- **Native Core (`DirectConnectCore.kt`):** Pure-Kotlin state machine (`IDLE`, `RINGING`, `OFFHOOK`, `UNKNOWN`), bounded call event history (no audio), caller-name resolution contract, monotonic `seq` counter, and explicit permission-based capability matrix (`canDetectState`, `canReadCallerNumber`, `canResolveContacts`, `canAnswerOrReject`, `canPlaceDirectCall`).
- **Native Manager (`DirectConnectManager.kt`):**
  - Android 12+ (`API 31+`, including Android 16): uses `TelephonyCallback.CallStateListener`.
  - Android 7–11 (`API 24–30`): uses legacy `PhoneStateListener`.
  - Answer/Reject: `TelecomManager.acceptRingingCall()` / `endCall()` strictly gated on `ANSWER_PHONE_CALLS` (Android 8+/9+) and `RINGING` state.
  - Contact lookup: queries `ContactsContract.PhoneLookup` only when `READ_CONTACTS` is granted.
- **Telecom-verified outgoing calls (`DirectActions.kt`):**
  - Uses `Uri.fromParts("tel", cleanPhone, null)` so `#` codes aren't dropped as URI fragments.
  - Verifies `TelecomManager.isInCall` transitions `false -> true` within 4s (adapted from OpenDroid's Apache-2.0 `CallFlowVerifier`). If `READ_PHONE_STATE` isn't granted, honestly reports `"unverified"` rather than claiming success.
- **Native Bridge Command:** `call_action` (snake_case JS/Rust, `callAction` Kotlin) supporting:
  - `status` — live call state, caller info, monotonic `seq`, capability matrix, recent call events
  - `answer` — answer ringing call if permitted
  - `reject` — reject/end call if permitted
  - `request_permissions` — prompts missing `READ_PHONE_STATE` / `ANSWER_PHONE_CALLS` / `READ_CONTACTS` explicitly on user demand
- **TypeScript Facade (`src/brain/directConnect.ts`):** Clean types, capability reporting, conversational summaries, and tool registration in `tools/registry.ts` + `tools/dispatch.ts`.

---

## 6. AI Providers & Cost Control

- **Gemini / Vertex AI:** Complex reasoning, vision/multimodal, long context, grounded web search (`GROUNDING_MODELS`).
- **Groq:** Ultra-fast conversational inference + Whisper Large v3 STT.
- **ElevenLabs (`src/brain/providers/elevenlabs.ts`):** High-quality TTS using `eleven_flash_v2_5` with `xi-api-key` header (never URL query param), Keystore secret `elevenlabsKey`, voice list/selection, configurable stability/similarity/speed, abort/timeout handling, and transparent fallback to on-device `speechSynthesis`.
- **Usage & Budget Tracker (`src/brain/usageTracker.ts`):** Tracks per-provider requests, estimated input/output tokens, TTS characters, and enforces optional user-configured daily limits so paid API usage is never silently unbounded.

---

## 7. Security & Control Model (`src/brain/safety.ts`)

Every action is categorized into one of three explicit tiers:
1. **`AUTO`:** Read-only queries, time/date, local math, media pause/play, flashlight, volume, app launching, call-state lookup.
2. **`CONFIRM`:** Outbound messages (SMS/WhatsApp), phone calls, answering/rejecting calls, calendar writes, deletions, memory wipe, system-altering tasks.
3. **`DENIED`:** Secret/stealth recording, financial transactions, password/PIN/OTP exfiltration, bypassing Android permissions or keyguard, unauthorized account access.

All evaluated actions append to a bounded, redacted **Action Audit Log** (`jarvis.astra.audit.v1`) with timestamp, action, tier, decision, and outcome.

---

## 8. Cross-Device & Future Ecosystem Path

ASTRA preserves the existing paired-PC WebSocket link (Tailscale + ECDSA handshake + OS biometric gate), Android TV network-ADB control (`TvAdb.kt`), Wake-on-LAN (`WakeOnLan.kt`), and pinned contract fixtures (`contracts/ecosystem-v1/`). Future extensions (PC handoff, wearables, dedicated `hey_astra.onnx` wake model, and optional VoIP AI calling) plug cleanly behind the same `ActionSpec` + `PhonePlugin` contracts.

---

## 9. Wake Phrase Strategy (Honesty Constraint)

The bundled openWakeWord model in `assets/` is `hey_jarvis.onnx`. ASTRA supports configurable wake identity (`"jarvis"` | `"astra"` | `"both"`) across transcript verification (`heardWakePhrase`, `commandAfterWake`) and STT prompting (`stt.ts`). True offline zero-network `"Hey Astra"` detection requires training/bundling a custom `hey_astra.onnx` model file; until then, `"Hey Jarvis"` remains the verified offline ONNX trigger and `"Hey Astra"` is documented as transcript/future-model ready (never falsely claimed as an offline trained model).

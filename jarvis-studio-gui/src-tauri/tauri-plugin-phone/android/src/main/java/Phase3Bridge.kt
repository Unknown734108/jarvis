package com.jarvis.phone

import android.content.Context
import android.graphics.BitmapFactory
import android.util.Base64
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.devanagari.DevanagariTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject

/**
 * Runtime IPC adapter for ASTRA Phase 3 native modules:
 *   - ScreenCaptureService (single-shot MediaProjection, never silent)
 *   - SpeakerProfileStore & SpeakerVerifier (honest unbundled status; never leaks embeddings)
 *   - EventLogDatabase & EventLogPolicy (Room `astra_event_log.db`, redacted pre-insert)
 *   - ReminderAlarms (SharedPreferences persistence + boot re-arm)
 *   - CompanionMood (live native operational mood priority)
 *   - ScreenPrivacyFilter (password redaction & sensitive-app blocking)
 *   - Unbundled ML Kit Text Recognition (on-device OCR, ~260 KB stub)
 */
internal object Phase3Bridge {
    private val rateLimiter = VoiceAuthPolicy.RateLimiter()

    fun screenCaptureStatus(deviceLocked: Boolean, activePackage: String): JSObject = JSObject().apply {
        val sensitive = ScreenPrivacyFilter.isSensitivePackage(activePackage)
        put("ok", true)
        put("status", ScreenCaptureService.lastStatus)
        put("hasCapture", ScreenCaptureService.lastCaptureJpeg != null)
        put("deviceLocked", deviceLocked)
        put("sensitivePackage", sensitive)
        put("summary", when {
            deviceLocked -> "Screen capture blocked while device is locked."
            sensitive -> "Screen capture blocked on a sensitive app."
            else -> "Single-shot capture ready (${ScreenCaptureService.lastStatus})."
        })
    }

    fun consumeScreenCapture(clearOnly: Boolean): JSObject {
        val bytes = ScreenCaptureService.lastCaptureJpeg
        ScreenCaptureService.clearLastCapture()
        if (clearOnly) {
            return JSObject().apply {
                put("ok", true)
                put("cleared", true)
                put("summary", "Cached single-shot capture cleared from memory.")
            }
        }
        if (bytes == null || bytes.isEmpty()) {
            return JSObject().apply {
                put("ok", false)
                put("code", "no_capture")
                put("summary", "No approved single-shot screen capture is available.")
            }
        }
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        return JSObject().apply {
            put("ok", true)
            put("mime", "image/jpeg")
            put("base64", b64)
            put("summary", "Captured one approved screen frame and cleared memory cache.")
        }
    }

    fun voiceAuthAction(context: Context, action: String, profileId: String, nowMs: Long = System.currentTimeMillis()): JSObject {
        val store = SpeakerProfileStore(context)
        return when (action.trim().lowercase()) {
            "status" -> {
                val profiles = store.summaryJson()
                JSObject().apply {
                    put("ok", true)
                    put("modelBundled", false)
                    put("modelLoaded", false)
                    put("modelId", "3dspeaker_speech_campplus_sv_en_voxceleb_16k")
                    put("keystoreReady", true)
                    put("enrolledCount", profiles.length())
                    put("profiles", JSArray().apply {
                        for (i in 0 until profiles.length()) put(profiles.getJSONObject(i))
                    })
                    put("rateLimitAllowed", rateLimiter.isAllowed(nowMs))
                    put("rateLimitWaitMs", rateLimiter.waitMs(nowMs))
                    put(
                        "summary",
                        "Speaker model weights are NOT bundled pending VoxCeleb (CC BY-SA 4.0) redistribution review. Keystore profile storage is ready.",
                    )
                }
            }
            "delete" -> {
                val clean = profileId.trim()
                if (clean.isEmpty()) {
                    JSObject().apply {
                        put("ok", false)
                        put("summary", "Profile id is required.")
                    }
                } else {
                    store.deleteProfile(clean)
                    JSObject().apply {
                        put("ok", true)
                        put("summary", "Removed enrolled voice profile.")
                    }
                }
            }
            "reset" -> {
                store.resetAll()
                rateLimiter.recordSuccess()
                JSObject().apply {
                    put("ok", true)
                    put("summary", "All enrolled voice profiles cleared from Keystore.")
                }
            }
            "enroll", "verify" -> JSObject().apply {
                put("ok", false)
                put("code", "model_not_bundled")
                put(
                    "summary",
                    "On-device voice identity is unavailable until a SHA-256-verified CAM++ ONNX model is installed. Use device PIN/biometric fallback.",
                )
            }
            else -> JSObject().apply {
                put("ok", false)
                put("summary", "Unknown voiceAuth action '$action'.")
            }
        }
    }

    fun eventLogAction(
        context: Context,
        action: String,
        id: String,
        category: String,
        title: String,
        detail: String,
        outcome: String,
        sinceMs: Long,
        limit: Int,
        nowMs: Long = System.currentTimeMillis(),
    ): JSObject {
        val db = EventLogDatabase.get(context).dao()
        db.deleteOlderThan(nowMs - EventLogPolicy.RETENTION_MS)
        return when (action.trim().lowercase()) {
            "record" -> {
                val cat = runCatching {
                    EventLogPolicy.Category.valueOf(category.trim().uppercase())
                }.getOrDefault(EventLogPolicy.Category.SYSTEM)
                val cleanId = id.trim().ifEmpty { "evt_${nowMs}_${(Math.random() * 10000).toInt()}" }
                val safeTitle = EventLogPolicy.redact(title.ifBlank { cat.name.lowercase() })
                val safeDetail = EventLogPolicy.redact(detail)
                val safeOutcome = outcome.trim().ifEmpty { "info" }.take(24)
                db.insert(EventLogEntity(cleanId, nowMs, cat.name, safeTitle, safeDetail, safeOutcome))
                JSObject().apply {
                    put("ok", true)
                    put("id", cleanId)
                    put("summary", "Event recorded (redacted).")
                }
            }
            "list" -> {
                val clamped = limit.coerceIn(1, 200)
                val rows = db.listSince(sinceMs.coerceAtLeast(0L), clamped)
                val items = JSArray()
                for (r in rows) {
                    items.put(
                        JSObject()
                            .put("id", r.id)
                            .put("ts", r.tsMs)
                            .put("category", r.category.lowercase())
                            .put("title", r.title)
                            .put("detail", r.detail)
                            .put("outcome", r.outcome),
                    )
                }
                JSObject().apply {
                    put("ok", true)
                    put("items", items)
                    put("summary", "${rows.size} event(s) loaded.")
                }
            }
            "summary" -> {
                val rows = db.listSince(sinceMs.coerceAtLeast(0L), 200).map { r ->
                    EventLogPolicy.EventEntry(
                        id = r.id,
                        tsMs = r.tsMs,
                        category = runCatching { EventLogPolicy.Category.valueOf(r.category) }
                            .getOrDefault(EventLogPolicy.Category.SYSTEM),
                        title = r.title,
                        detail = r.detail,
                        outcome = r.outcome,
                    )
                }
                val text = EventLogPolicy.summarizeSince(rows, sinceMs.coerceAtLeast(0L))
                JSObject().apply {
                    put("ok", true)
                    put("count", rows.size)
                    put("summary", text)
                }
            }
            "delete" -> {
                val removed = db.deleteById(id.trim())
                JSObject().apply {
                    put("ok", removed > 0)
                    put("summary", if (removed > 0) "Deleted event." else "Event not found.")
                }
            }
            "clear" -> {
                db.clearAll()
                JSObject().apply {
                    put("ok", true)
                    put("summary", "Cleared all native EventLog entries.")
                }
            }
            else -> JSObject().apply {
                put("ok", false)
                put("summary", "Unknown eventLog action '$action'.")
            }
        }
    }

    fun reminderAlarmsAction(
        context: Context,
        action: String,
        id: String,
        label: String,
        triggerAtMs: Long,
        recurringDaily: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): JSObject {
        val current = ReminderAlarms.load(context)
        return when (action.trim().lowercase()) {
            "upsert" -> {
                val cleanId = id.trim()
                if (cleanId.isEmpty() || triggerAtMs <= 0L) {
                    return JSObject().apply {
                        put("ok", false)
                        put("summary", "Reminder id and valid triggerAtMs are required.")
                    }
                }
                val next = ReminderAlarms.upsert(
                    current,
                    ReminderAlarms.Entry(cleanId, label.trim().take(160), triggerAtMs, recurringDaily),
                )
                ReminderAlarms.save(context, next)
                val sched = ReminderAlarms.scheduleNext(context, next, nowMs)
                JSObject().apply {
                    put("ok", true)
                    put("count", next.size)
                    put("scheduled", sched.scheduled)
                    put("exact", sched.exact)
                    put("notifications", sched.notifications)
                    put("nextAtMs", sched.nextAtMs)
                    if (sched.error.isNotEmpty()) put("error", sched.error)
                    put(
                        "summary",
                        when {
                            sched.scheduled && sched.exact && sched.notifications ->
                                "Reminder scheduled on Android AlarmManager (exact)."
                            sched.scheduled && !sched.notifications ->
                                "Reminder scheduled, but notifications are disabled in Android settings."
                            sched.scheduled ->
                                "Reminder scheduled (inexact fallback — grant exact alarms for precise timing)."
                            else ->
                                "Reminder saved, but OS alarm scheduling failed: ${sched.error.ifBlank { "no upcoming trigger" }}"
                        },
                    )
                }
            }
            "remove" -> {
                val next = ReminderAlarms.remove(current, id.trim())
                ReminderAlarms.save(context, next)
                val sched = ReminderAlarms.scheduleNext(context, next, nowMs)
                JSObject().apply {
                    put("ok", true)
                    put("count", next.size)
                    put("scheduled", sched.scheduled)
                    put("summary", "Reminder removed (${next.size} remaining).")
                }
            }
            "evaluate" -> {
                val plan = ReminderAlarms.evaluate(current, nowMs)
                JSObject().apply {
                    put("ok", true)
                    put("fireNow", entriesToJsArray(plan.fireNow))
                    put("droppedLate", entriesToJsArray(plan.droppedLate))
                    put("future", entriesToJsArray(plan.future))
                    put("summary", "${plan.fireNow.size} due, ${plan.droppedLate.size} late, ${plan.future.size} upcoming.")
                }
            }
            "list" -> JSObject().apply {
                put("ok", true)
                put("items", entriesToJsArray(current))
                put("summary", "${current.size} persisted reminder(s).")
            }
            else -> JSObject().apply {
                put("ok", false)
                put("summary", "Unknown reminderAlarms action '$action'.")
            }
        }
    }

    private fun entriesToJsArray(entries: List<ReminderAlarms.Entry>): JSArray = JSArray().apply {
        for (e in entries) {
            put(
                JSObject()
                    .put("id", e.id)
                    .put("label", e.label)
                    .put("triggerAtMs", e.triggerAtMs)
                    .put("recurringDaily", e.recurringDaily),
            )
        }
    }

    fun companionMood(
        deviceLocked: Boolean,
        activePackage: String,
        awaitingApproval: Boolean,
        stuckError: Boolean,
        lookingOrListening: Boolean,
        working: Boolean,
    ): JSObject {
        val guarded = deviceLocked || ScreenPrivacyFilter.isSensitivePackage(activePackage)
        val mood = CompanionMood.resolve(
            CompanionMood.Signals(
                stopping = false,
                guardedScreen = guarded,
                awaitingApproval = awaitingApproval,
                stuckError = stuckError,
                lookingOrListening = lookingOrListening,
                working = working,
            ),
        )
        return JSObject().apply {
            put("ok", true)
            put("mood", mood.name.lowercase())
            put("blipState", mood.blipState)
            put("reason", mood.reason)
            put("summary", mood.reason)
        }
    }

    fun safeScreenText(nodes: List<ScreenPrivacyFilter.NodeSummary>, activePackage: String): JSObject {
        val covered = ScreenPrivacyFilter.isCoveredScreen(nodes, activePackage)
        if (covered) {
            return JSObject().apply {
                put("ok", false)
                put("covered", true)
                put("code", "sensitive_screen")
                put("summary", "Screen contains a password field or sensitive app — text extraction blocked.")
            }
        }
        val lines = ScreenPrivacyFilter.safeTextLines(nodes)
        val arr = JSArray()
        for (line in lines) arr.put(line)
        return JSObject().apply {
            put("ok", true)
            put("covered", false)
            put("lines", arr)
            put("text", lines.joinToString("\n"))
            put("summary", "Extracted ${lines.size} safe visible line(s).")
        }
    }

    /** Run unbundled Google Play Services ML Kit Text Recognition (Latin or Devanagari). */
    fun recognizeTextOffline(
        base64Input: String,
        useLastCapture: Boolean,
        script: String = "latin",
        onDone: (JSObject) -> Unit,
    ) {
        val bytes = try {
            when {
                useLastCapture -> ScreenCaptureService.lastCaptureJpeg
                base64Input.isNotBlank() -> Base64.decode(base64Input, Base64.DEFAULT)
                else -> null
            }
        } catch (_: IllegalArgumentException) {
            null
        }
        if (bytes == null || bytes.isEmpty()) {
            onDone(JSObject().apply {
                put("ok", false)
                put("code", "no_image")
                put("summary", "No valid image supplied for offline OCR.")
            })
            return
        }
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        if (bmp == null) {
            onDone(JSObject().apply {
                put("ok", false)
                put("code", "decode_failed")
                put("summary", "Could not decode image bytes for OCR.")
            })
            return
        }
        if (useLastCapture) ScreenCaptureService.clearLastCapture()
        val isDevanagari = script.trim().equals("devanagari", ignoreCase = true)
        val recognizer = if (isDevanagari) {
            TextRecognition.getClient(DevanagariTextRecognizerOptions.Builder().build())
        } else {
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        }
        val engineId = if (isDevanagari) "mlkit_play_services_devanagari" else "mlkit_play_services_latin"
        val image = InputImage.fromBitmap(bmp, 0)
        recognizer.process(image)
            .addOnSuccessListener { visionText ->
                val redacted = EventLogPolicy.redact(visionText.text)
                bmp.recycle()
                recognizer.close()
                onDone(JSObject().apply {
                    put("ok", true)
                    put("engine", engineId)
                    put("script", if (isDevanagari) "devanagari" else "latin")
                    put("text", redacted)
                    put("summary", if (redacted.isBlank()) "No readable text found." else "Extracted ${redacted.length} character(s) on-device ($engineId).")
                })
            }
            .addOnFailureListener { err ->
                bmp.recycle()
                recognizer.close()
                onDone(JSObject().apply {
                    put("ok", false)
                    put("code", "ocr_unavailable")
                    put("engine", engineId)
                    put(
                        "summary",
                        "ML Kit $engineId failed (model may still be downloading via Google Play Services): ${err.message ?: "unknown error"}",
                    )
                })
            }
    }
}

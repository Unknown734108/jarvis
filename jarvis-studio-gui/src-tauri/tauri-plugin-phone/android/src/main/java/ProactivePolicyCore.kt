package com.jarvis.phone

import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone

/**
 * Pure JVM persistent proactive intelligence & autonomous call trigger policy
 * (Objectives 2 & 4). Evaluates persisted background triggers independently of
 * any visible WebView/HUD.
 *
 * Strictly enforces:
 *   - Quiet hours (including midnight wrap, e.g. 22:00 -> 07:30)
 *   - Cooldowns & per-key deduplication across process restarts
 *   - Muted topics
 *   - Emergency Privacy Mode suppression
 *   - Separate decision tiers: SILENT | NOTIFICATION | AUTONOMOUS_CALL_ELIGIBLE
 *   - Autonomous calls are strictly opt-in and capped per-hour and per-day.
 */
internal object ProactivePolicyCore {
    enum class Severity { LOW, NORMAL, HIGH, CRITICAL }
    enum class Disposition { SUPPRESSED, NOTIFICATION, CALL_ELIGIBLE }

    data class Config(
        val enabled: Boolean = true,
        val privacyMode: Boolean = false,
        val autonomousCallingOptIn: Boolean = false,
        val minCallSeverity: Severity = Severity.CRITICAL,
        val quietStartMinutes: Int = 22 * 60,
        val quietEndMinutes: Int = 7 * 60 + 30,
        val cooldownMs: Long = 30 * 60_000L,
        val maxCallsPerHour: Int = 1,
        val maxCallsPerDay: Int = 3,
        val mutedTopics: Set<String> = emptySet(),
    )

    data class Trigger(
        val id: String,
        val dedupeKey: String,
        val topic: String,
        val title: String,
        val severity: Severity,
        val createdAtMs: Long,
        val dueAtMs: Long,
        val expiresAtMs: Long = Long.MAX_VALUE,
        val acknowledged: Boolean = false,
        val processedAtMs: Long = 0L,
    )

    data class Decision(
        val triggerId: String,
        val disposition: Disposition,
        val reason: String,
    )

    data class HistoryState(
        val lastGlobalNudgeMs: Long = 0L,
        val firedKeys: Map<String, Long> = emptyMap(),
        val callTimestampsMs: List<Long> = emptyList(),
    )

    fun minutesOfDay(nowMs: Long, tz: TimeZone = TimeZone.getDefault()): Int {
        val cal = Calendar.getInstance(tz).apply { timeInMillis = nowMs }
        return cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    }

    fun isInQuietHours(cfg: Config, nowMs: Long, tz: TimeZone = TimeZone.getDefault()): Boolean {
        val start = cfg.quietStartMinutes
        val end = cfg.quietEndMinutes
        if (start == end || start < 0 || end < 0) return false
        val cur = minutesOfDay(nowMs, tz)
        return if (start < end) cur in start until end else (cur >= start || cur < end)
    }

    fun evaluate(
        trigger: Trigger,
        cfg: Config,
        history: HistoryState,
        nowMs: Long,
        tz: TimeZone = TimeZone.getDefault(),
    ): Decision {
        if (!cfg.enabled) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Proactive scheduler paused by user.")
        }
        if (cfg.privacyMode) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Emergency Privacy Mode is active.")
        }
        if (trigger.acknowledged || trigger.processedAtMs > 0L) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Trigger already acknowledged or processed.")
        }
        if (trigger.dueAtMs > nowMs) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Trigger not yet due.")
        }
        if (nowMs > trigger.expiresAtMs) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Trigger expired before wake window.")
        }
        if (trigger.topic.trim().lowercase() in cfg.mutedTopics.map { it.trim().lowercase() }) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Topic '${trigger.topic}' is muted.")
        }
        val prevKeyMs = history.firedKeys[trigger.dedupeKey]
        if (prevKeyMs != null && nowMs - prevKeyMs < cfg.cooldownMs) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Deduplicated within cooldown window.")
        }
        if (trigger.severity == Severity.LOW) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Low-severity event suppressed.")
        }

        val quiet = isInQuietHours(cfg, nowMs, tz)
        val wantsCall = cfg.autonomousCallingOptIn && trigger.severity.ordinal >= cfg.minCallSeverity.ordinal
        if (wantsCall && trigger.severity != Severity.LOW && trigger.severity != Severity.NORMAL) {
            if (quiet && trigger.severity != Severity.CRITICAL) {
                return Decision(trigger.id, Disposition.NOTIFICATION, "Held from calling during quiet hours.")
            }
            val hourAgo = nowMs - 60 * 60_000L
            val dayAgo = nowMs - 24 * 60 * 60_000L
            val callsLastHour = history.callTimestampsMs.count { it >= hourAgo }
            val callsLastDay = history.callTimestampsMs.count { it >= dayAgo }
            if (callsLastHour >= cfg.maxCallsPerHour) {
                return Decision(trigger.id, Disposition.NOTIFICATION, "Hourly autonomous call cap reached.")
            }
            if (callsLastDay >= cfg.maxCallsPerDay) {
                return Decision(trigger.id, Disposition.NOTIFICATION, "Daily autonomous call cap reached.")
            }
            return Decision(
                trigger.id,
                Disposition.CALL_ELIGIBLE,
                "Severity ${trigger.severity} meets opt-in autonomous calling policy.",
            )
        }

        if (quiet && trigger.severity != Severity.CRITICAL) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Suppressed during quiet hours.")
        }
        if (trigger.severity != Severity.CRITICAL && history.lastGlobalNudgeMs > 0L && nowMs - history.lastGlobalNudgeMs < cfg.cooldownMs) {
            return Decision(trigger.id, Disposition.SUPPRESSED, "Global proactive cooldown active.")
        }
        return Decision(trigger.id, Disposition.NOTIFICATION, "Eligible for local notification (calling not authorized).")
    }

    fun triggersToJson(items: List<Trigger>): String {
        val arr = JSONArray()
        for (t in items) {
            arr.put(
                JSONObject()
                    .put("id", t.id)
                    .put("dedupeKey", t.dedupeKey)
                    .put("topic", t.topic)
                    .put("title", t.title)
                    .put("severity", t.severity.name)
                    .put("createdAtMs", t.createdAtMs)
                    .put("dueAtMs", t.dueAtMs)
                    .put("expiresAtMs", t.expiresAtMs)
                    .put("acknowledged", t.acknowledged)
                    .put("processedAtMs", t.processedAtMs),
            )
        }
        return arr.toString()
    }

    fun triggersFromJson(json: String): List<Trigger> {
        val arr = try {
            JSONArray(json)
        } catch (_: Exception) {
            return emptyList()
        }
        val out = mutableListOf<Trigger>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optString("id").trim()
            if (id.isEmpty()) continue
            val sev = runCatching { Severity.valueOf(o.optString("severity", "NORMAL")) }
                .getOrDefault(Severity.NORMAL)
            out.add(
                Trigger(
                    id = id,
                    dedupeKey = o.optString("dedupeKey", id),
                    topic = o.optString("topic", "general"),
                    title = o.optString("title", ""),
                    severity = sev,
                    createdAtMs = o.optLong("createdAtMs", 0L),
                    dueAtMs = o.optLong("dueAtMs", 0L),
                    expiresAtMs = o.optLong("expiresAtMs", Long.MAX_VALUE),
                    acknowledged = o.optBoolean("acknowledged", false),
                    processedAtMs = o.optLong("processedAtMs", 0L),
                ),
            )
        }
        return out
    }
}

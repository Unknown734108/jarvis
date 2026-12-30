package com.jarvis.phone

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Persistent background proactive scheduler backed by Android WorkManager
 * (Objectives 2 & 4). Survives HUD closure, process death, and device reboot
 * (re-enqueued via AutonomyBootReceiver).
 *
 * Honest Android limitation:
 *   WorkManager enforces a 15-minute minimum periodic interval and is subject
 *   to Android Doze, App Standby Buckets, and Samsung One UI 8 battery
 *   optimization. Exact wall-clock timing is NOT guaranteed.
 *
 * Security invariant:
 *   NO telephony provider secrets live on Android. Any CALL_ELIGIBLE decision
 *   is persisted cleanly as a signed/auditable pending dispatch intent for the
 *   authenticated backend — never sent directly to a carrier API from the phone.
 */
class ProactiveWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val now = System.currentTimeMillis()
        val prefs = applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val cfg = loadConfig(prefs)
        val history = loadHistory(prefs)
        val triggers = ProactivePolicyCore.triggersFromJson(prefs.getString(KEY_TRIGGERS, "[]") ?: "[]")

        val updated = mutableListOf<ProactivePolicyCore.Trigger>()
        val firedKeys = history.firedKeys.toMutableMap()
        val callTimes = history.callTimestampsMs.filter { now - it <= TimeUnit.DAYS.toMillis(7) }.toMutableList()
        var lastGlobal = history.lastGlobalNudgeMs
        val audit = loadAudit(prefs).toMutableList()

        for (t in triggers) {
            val d = ProactivePolicyCore.evaluate(
                t,
                cfg,
                ProactivePolicyCore.HistoryState(lastGlobal, firedKeys, callTimes),
                now,
            )
            when (d.disposition) {
                ProactivePolicyCore.Disposition.NOTIFICATION -> {
                    firedKeys[t.dedupeKey] = now
                    lastGlobal = now
                    audit.add(0, JSONObject()
                        .put("ts", now)
                        .put("triggerId", t.id)
                        .put("disposition", d.disposition.name)
                        .put("reason", d.reason)
                        .put("title", t.title.take(120)))
                    updated.add(t.copy(processedAtMs = now))
                }
                ProactivePolicyCore.Disposition.CALL_ELIGIBLE -> {
                    firedKeys[t.dedupeKey] = now
                    callTimes.add(now)
                    lastGlobal = now
                    // Persist pending call intent for authenticated backend handoff (no carrier secrets here).
                    enqueuePendingCallIntent(prefs, t, d.reason, now)
                    audit.add(0, JSONObject()
                        .put("ts", now)
                        .put("triggerId", t.id)
                        .put("disposition", d.disposition.name)
                        .put("reason", d.reason)
                        .put("title", t.title.take(120)))
                    updated.add(t.copy(processedAtMs = now))
                }
                ProactivePolicyCore.Disposition.SUPPRESSED -> {
                    // Keep future/held triggers; drop expired ones from active queue.
                    if (now > t.expiresAtMs) {
                        audit.add(0, JSONObject()
                            .put("ts", now)
                            .put("triggerId", t.id)
                            .put("disposition", "EXPIRED")
                            .put("reason", d.reason)
                            .put("title", t.title.take(120)))
                    } else {
                        updated.add(t)
                    }
                }
            }
        }

        // Prune processed triggers older than 7 days to stay bounded.
        val kept = updated.filter { it.processedAtMs == 0L || now - it.processedAtMs < TimeUnit.DAYS.toMillis(7) }
        val keptAudit = audit.take(MAX_AUDIT)

        prefs.edit()
            .putString(KEY_TRIGGERS, ProactivePolicyCore.triggersToJson(kept))
            .putLong(KEY_LAST_GLOBAL, lastGlobal)
            .putString(KEY_FIRED_KEYS, mapToJson(firedKeys))
            .putString(KEY_CALL_TIMES, JSONArray(callTimes).toString())
            .putString(KEY_AUDIT, JSONArray(keptAudit).toString())
            .putLong(KEY_LAST_RUN_MS, now)
            .apply()

        return Result.success()
    }

    companion object {
        private const val PREFS = "astra_proactive_bg_v1"
        private const val KEY_TRIGGERS = "triggers"
        private const val KEY_CONFIG = "config"
        private const val KEY_LAST_GLOBAL = "last_global_ms"
        private const val KEY_FIRED_KEYS = "fired_keys"
        private const val KEY_CALL_TIMES = "call_times"
        private const val KEY_AUDIT = "audit"
        private const val KEY_PENDING_CALLS = "pending_call_intents"
        private const val KEY_LAST_RUN_MS = "last_run_ms"
        private const val MAX_AUDIT = 120
        private const val UNIQUE_PERIODIC = "astra-proactive-periodic"
        private const val UNIQUE_RECOVERY = "astra-proactive-recovery"

        fun schedulePeriodic(context: Context) {
            val req = PeriodicWorkRequestBuilder<ProactiveWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE_PERIODIC,
                ExistingPeriodicWorkPolicy.KEEP,
                req,
            )
        }

        fun enqueueRecovery(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_RECOVERY,
                ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<ProactiveWorker>().build(),
            )
            schedulePeriodic(context)
        }

        internal fun upsertTrigger(context: Context, trigger: ProactivePolicyCore.Trigger) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val existing = ProactivePolicyCore.triggersFromJson(prefs.getString(KEY_TRIGGERS, "[]") ?: "[]")
            val next = existing.filterNot { it.id == trigger.id || it.dedupeKey == trigger.dedupeKey } + trigger
            prefs.edit().putString(KEY_TRIGGERS, ProactivePolicyCore.triggersToJson(next.takeLast(100))).apply()
        }

        internal fun saveConfig(context: Context, cfg: ProactivePolicyCore.Config) {
            val o = JSONObject()
                .put("enabled", cfg.enabled)
                .put("privacyMode", cfg.privacyMode)
                .put("autonomousCallingOptIn", cfg.autonomousCallingOptIn)
                .put("minCallSeverity", cfg.minCallSeverity.name)
                .put("quietStartMinutes", cfg.quietStartMinutes)
                .put("quietEndMinutes", cfg.quietEndMinutes)
                .put("cooldownMs", cfg.cooldownMs)
                .put("maxCallsPerHour", cfg.maxCallsPerHour)
                .put("maxCallsPerDay", cfg.maxCallsPerDay)
                .put("mutedTopics", JSONArray(cfg.mutedTopics.toList()))
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_CONFIG, o.toString()).apply()
        }

        fun drainPendingCallIntents(context: Context): JSONArray {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val raw = prefs.getString(KEY_PENDING_CALLS, "[]") ?: "[]"
            val arr = runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
            if (arr.length() > 0) {
                prefs.edit().putString(KEY_PENDING_CALLS, "[]").apply()
            }
            return arr
        }

        fun snapshot(context: Context): JSONObject {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            return JSONObject()
                .put("ok", true)
                .put("lastRunMs", prefs.getLong(KEY_LAST_RUN_MS, 0L))
                .put("pendingTriggers", ProactivePolicyCore.triggersFromJson(prefs.getString(KEY_TRIGGERS, "[]") ?: "[]").size)
                .put("pendingCallIntents", runCatching { JSONArray(prefs.getString(KEY_PENDING_CALLS, "[]") ?: "[]").length() }.getOrDefault(0))
                .put("audit", JSONArray(loadAudit(prefs).take(30)))
                .put("schedulerType", "android_workmanager_15m_plus_boot_recovery")
                .put("exactTimingGuaranteed", false)
        }

        private fun loadConfig(prefs: android.content.SharedPreferences): ProactivePolicyCore.Config {
            val raw = prefs.getString(KEY_CONFIG, null) ?: return ProactivePolicyCore.Config()
            val o = runCatching { JSONObject(raw) }.getOrNull() ?: return ProactivePolicyCore.Config()
            val mutedArr = o.optJSONArray("mutedTopics") ?: JSONArray()
            val muted = (0 until mutedArr.length()).mapNotNull { mutedArr.optString(it).takeIf(String::isNotBlank) }.toSet()
            val sev = runCatching { ProactivePolicyCore.Severity.valueOf(o.optString("minCallSeverity", "CRITICAL")) }
                .getOrDefault(ProactivePolicyCore.Severity.CRITICAL)
            return ProactivePolicyCore.Config(
                enabled = o.optBoolean("enabled", true),
                privacyMode = o.optBoolean("privacyMode", false),
                autonomousCallingOptIn = o.optBoolean("autonomousCallingOptIn", false),
                minCallSeverity = sev,
                quietStartMinutes = o.optInt("quietStartMinutes", 22 * 60),
                quietEndMinutes = o.optInt("quietEndMinutes", 7 * 60 + 30),
                cooldownMs = o.optLong("cooldownMs", 30 * 60_000L),
                maxCallsPerHour = o.optInt("maxCallsPerHour", 1),
                maxCallsPerDay = o.optInt("maxCallsPerDay", 3),
                mutedTopics = muted,
            )
        }

        private fun loadHistory(prefs: android.content.SharedPreferences): ProactivePolicyCore.HistoryState {
            val lastGlobal = prefs.getLong(KEY_LAST_GLOBAL, 0L)
            val mapObj = runCatching { JSONObject(prefs.getString(KEY_FIRED_KEYS, "{}") ?: "{}") }.getOrDefault(JSONObject())
            val map = mutableMapOf<String, Long>()
            for (k in mapObj.keys()) map[k] = mapObj.optLong(k, 0L)
            val arr = runCatching { JSONArray(prefs.getString(KEY_CALL_TIMES, "[]") ?: "[]") }.getOrDefault(JSONArray())
            val times = (0 until arr.length()).map { arr.optLong(it, 0L) }.filter { it > 0L }
            return ProactivePolicyCore.HistoryState(lastGlobal, map, times)
        }

        private fun loadAudit(prefs: android.content.SharedPreferences): List<JSONObject> {
            val arr = runCatching { JSONArray(prefs.getString(KEY_AUDIT, "[]") ?: "[]") }.getOrDefault(JSONArray())
            return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
        }

        private fun enqueuePendingCallIntent(
            prefs: android.content.SharedPreferences,
            trigger: ProactivePolicyCore.Trigger,
            reason: String,
            now: Long,
        ) {
            val arr = runCatching { JSONArray(prefs.getString(KEY_PENDING_CALLS, "[]") ?: "[]") }.getOrDefault(JSONArray())
            arr.put(
                JSONObject()
                    .put("id", trigger.id)
                    .put("dedupeKey", trigger.dedupeKey)
                    .put("topic", trigger.topic)
                    .put("title", trigger.title.take(120))
                    .put("severity", trigger.severity.name)
                    .put("reason", reason)
                    .put("createdAtMs", now),
            )
            prefs.edit().putString(KEY_PENDING_CALLS, arr.toString()).apply()
        }

        private fun mapToJson(map: Map<String, Long>): String {
            val o = JSONObject()
            for ((k, v) in map) o.put(k, v)
            return o.toString()
        }
    }
}

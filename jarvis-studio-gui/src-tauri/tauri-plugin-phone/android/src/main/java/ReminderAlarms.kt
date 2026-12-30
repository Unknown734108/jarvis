package com.jarvis.phone

import kotlin.math.abs
import kotlin.math.min

/**
 * Pure JVM reminder alarm scheduling & deduplication policy (Track 5).
 * Keeps alarm state math testable without Android AlarmManager.
 */
internal object ReminderAlarms {
    /** Alarms older than 10 minutes after a reboot/Doze wake are marked missed rather than ringing late. */
    const val LATE_MS = 10 * 60_000L

    data class Entry(
        val id: String,
        val label: String,
        val triggerAtMs: Long,
        val recurringDaily: Boolean = false,
    )

    data class DispatchPlan(
        val fireNow: List<Entry>,
        val droppedLate: List<Entry>,
        val future: List<Entry>,
    )

    /** Insert or update by id (deduplicating repeated schedules). */
    fun upsert(existing: List<Entry>, entry: Entry): List<Entry> =
        existing.filterNot { it.id == entry.id } + entry

    fun remove(existing: List<Entry>, id: String): List<Entry> =
        existing.filterNot { it.id == id }

    /** Split stored reminders into fireNow / droppedLate / future at `nowMs`. */
    fun evaluate(entries: List<Entry>, nowMs: Long): DispatchPlan {
        val fireNow = mutableListOf<Entry>()
        val droppedLate = mutableListOf<Entry>()
        val future = mutableListOf<Entry>()
        for (e in entries.sortedBy { it.triggerAtMs }) {
            when {
                e.triggerAtMs > nowMs -> future.add(e)
                nowMs - e.triggerAtMs <= LATE_MS -> fireNow.add(e)
                else -> droppedLate.add(e)
            }
        }
        return DispatchPlan(fireNow, droppedLate, future)
    }

    /** After firing, roll recurring reminders forward by 24h and remove one-shot items. */
    fun advanceAfterFire(entries: List<Entry>, firedIds: Set<String>, dayMs: Long = 24 * 60 * 60_000L): List<Entry> =
        entries.mapNotNull { e ->
            if (e.id !in firedIds) e
            else if (e.recurringDaily) e.copy(triggerAtMs = e.triggerAtMs + dayMs)
            else null
        }

    /** True when two alarm times collide within `windowMs`. */
    fun isDuplicateTime(aMs: Long, bMs: Long, windowMs: Long = 60_000L): Boolean =
        abs(aMs - bMs) <= min(windowMs, LATE_MS)

    private const val PREFS = "astra_reminder_alarms_v1"
    private const val KEY_ENTRIES = "entries"

    fun toJson(entries: List<Entry>): String {
        val arr = org.json.JSONArray()
        for (e in entries) {
            arr.put(
                org.json.JSONObject()
                    .put("id", e.id)
                    .put("label", e.label)
                    .put("triggerAtMs", e.triggerAtMs)
                    .put("recurringDaily", e.recurringDaily),
            )
        }
        return arr.toString()
    }

    fun fromJson(json: String): List<Entry> {
        val arr = try {
            org.json.JSONArray(json)
        } catch (_: Exception) {
            return emptyList()
        }
        val out = mutableListOf<Entry>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.optString("id").trim()
            val label = o.optString("label").trim()
            val at = o.optLong("triggerAtMs", -1L)
            if (id.isNotEmpty() && at > 0L) {
                out.add(Entry(id, label, at, o.optBoolean("recurringDaily", false)))
            }
        }
        return out
    }

    fun load(context: android.content.Context): List<Entry> {
        val raw = context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
            .getString(KEY_ENTRIES, "[]") ?: "[]"
        return fromJson(raw)
    }

    fun save(context: android.content.Context, entries: List<Entry>) {
        context.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ENTRIES, toJson(entries))
            .apply()
    }

    /** Re-evaluate stored reminders after boot/update and persist updated list. */
    fun onBoot(context: android.content.Context, nowMs: Long = System.currentTimeMillis()): DispatchPlan {
        val existing = load(context)
        val plan = evaluate(existing, nowMs)
        val next = advanceAfterFire(
            existing,
            (plan.fireNow + plan.droppedLate).map { it.id }.toSet(),
        )
        save(context, next)
        return plan
    }
}

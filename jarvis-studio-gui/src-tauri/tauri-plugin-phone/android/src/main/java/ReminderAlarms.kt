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

    data class ScheduleResult(
        val scheduled: Boolean,
        val exact: Boolean,
        val notifications: Boolean,
        val nextAtMs: Long,
        val error: String = "",
    )

    const val CHANNEL_ID = "astra_reminders"
    const val ACTION_FIRE = "com.jarvis.phone.REMINDER_FIRE"
    private const val REQUEST_CODE = 7310
    private const val NOTIFICATION_BASE = 7320

    private fun pendingIntent(context: android.content.Context): android.app.PendingIntent {
        val intent = android.content.Intent(context, ReminderAlarmReceiver::class.java).setAction(ACTION_FIRE)
        return android.app.PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /** Schedule the earliest upcoming reminder with Android AlarmManager. Returns honest status. */
    fun scheduleNext(context: android.content.Context, entries: List<Entry>, nowMs: Long = System.currentTimeMillis()): ScheduleResult {
        val notifications = androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()
        val am = context.getSystemService(android.content.Context.ALARM_SERVICE) as? android.app.AlarmManager
            ?: return ScheduleResult(false, false, notifications, -1L, "AlarmManager unavailable.")
        val pi = pendingIntent(context)
        val next = entries.filter { it.triggerAtMs > nowMs }.minByOrNull { it.triggerAtMs }
        if (next == null) {
            am.cancel(pi)
            return ScheduleResult(false, false, notifications, -1L)
        }
        return try {
            val canExact = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
                am.canScheduleExactAlarms()
            } else {
                true
            }
            if (canExact) {
                am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, next.triggerAtMs, pi)
            } else {
                am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, next.triggerAtMs, pi)
            }
            ScheduleResult(true, canExact, notifications, next.triggerAtMs)
        } catch (e: SecurityException) {
            try {
                am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, next.triggerAtMs, pi)
                ScheduleResult(true, false, notifications, next.triggerAtMs, "Exact alarm denied; scheduled inexact.")
            } catch (e2: Exception) {
                ScheduleResult(false, false, notifications, -1L, e2.message ?: "Alarm scheduling denied.")
            }
        } catch (e: Exception) {
            ScheduleResult(false, false, notifications, -1L, e.message ?: "Alarm scheduling failed.")
        }
    }

    private fun ensureChannel(context: android.content.Context) {
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.O) return
        val nm = context.getSystemService(android.app.NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                android.app.NotificationChannel(
                    CHANNEL_ID,
                    "ASTRA Reminders",
                    android.app.NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = "Scheduled reminders created in ASTRA." },
            )
        }
    }

    internal fun postReminderNotification(context: android.content.Context, entry: Entry) {
        if (!androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        ensureChannel(context)
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
        val contentPi = launch?.let {
            android.app.PendingIntent.getActivity(
                context,
                entry.id.hashCode(),
                it,
                android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
            )
        }
        val notif = androidx.core.app.NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("ASTRA Reminder")
            .setContentText(entry.label.ifBlank { "Scheduled reminder" })
            .setPriority(androidx.core.app.NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .apply { if (contentPi != null) setContentIntent(contentPi) }
            .build()
        val id = NOTIFICATION_BASE + (entry.id.hashCode() and 0x3FF)
        try {
            androidx.core.app.NotificationManagerCompat.from(context).notify(id, notif)
        } catch (_: SecurityException) {
            // Notification permission revoked between check and notify.
        }
    }

    /** Re-evaluate stored reminders after boot/update or alarm fire, post due ones, and re-arm next. */
    fun onAlarm(context: android.content.Context, nowMs: Long = System.currentTimeMillis()): DispatchPlan {
        val existing = load(context)
        val plan = evaluate(existing, nowMs)
        for (due in plan.fireNow) {
            postReminderNotification(context, due)
        }
        val next = advanceAfterFire(
            existing,
            (plan.fireNow + plan.droppedLate).map { it.id }.toSet(),
        )
        save(context, next)
        scheduleNext(context, next, nowMs)
        return plan
    }

    /** Re-evaluate stored reminders after boot/update and persist updated list + re-arm alarm. */
    fun onBoot(context: android.content.Context, nowMs: Long = System.currentTimeMillis()): DispatchPlan =
        onAlarm(context, nowMs)
}

class ReminderAlarmReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(context: android.content.Context, intent: android.content.Intent?) {
        ReminderAlarms.onAlarm(context)
    }
}

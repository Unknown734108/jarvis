package com.jarvis.phone

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat

/** Pure-Kotlin Android 14–16 foreground-service type policy for Internet calls. */
internal object InternetCallFgsPolicy {
    enum class FgsMode { PHONE_CALL, MICROPHONE, STOP }

    fun modeFor(action: String?, micGranted: Boolean): FgsMode = when (action) {
        InternetCallService.ACTION_INCOMING -> FgsMode.PHONE_CALL
        InternetCallService.ACTION_ANSWER -> if (micGranted) FgsMode.MICROPHONE else FgsMode.PHONE_CALL
        else -> FgsMode.STOP
    }

    /** Exact bitmask for `startForeground(id, notif, type)` on API 29+. */
    fun serviceTypeMask(mode: FgsMode, sdkInt: Int): Int = when {
        sdkInt < Build.VERSION_CODES.Q -> 0
        mode == FgsMode.MICROPHONE && sdkInt >= Build.VERSION_CODES.R ->
            ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        mode == FgsMode.MICROPHONE ->
            ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        mode == FgsMode.PHONE_CALL ->
            ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        else -> 0
    }
}

/**
 * Compliant Android foreground service for ASTRA Internet-Only Voice Calls.
 *
 * UI & Branding rule:
 *   Strictly normal smartphone call presentation — caller "ASTRA" with official
 *   launcher icon, Answer/Decline/End actions, optional full-screen intent ONLY
 *   when permitted by Android 14+ (`canUseFullScreenIntent`). NO Blip character.
 *
 * Security / Android 14–16 FGS Safety:
 *   - Uses `foregroundServiceType="phoneCall"` while ringing — NEVER claims
 *     `microphone` before the user explicitly taps Answer.
 *   - Upgrades to `phoneCall|microphone` on `ACTION_ANSWER` ONLY when
 *     `RECORD_AUDIO` permission is granted (otherwise stays `phoneCall` and
 *     records `mic_permission_required` honestly instead of crashing).
 *   - Force-stopped apps cannot receive calls; documented honestly.
 *   - STOP / End immediately releases notification and marks call ended/cancelled.
 */
class InternetCallService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannels(this)
        val now = System.currentTimeMillis()
        when (intent?.action) {
            ACTION_INCOMING -> {
                val callId = intent.getStringExtra(EXTRA_CALL_ID).orEmpty()
                val room = intent.getStringExtra(EXTRA_ROOM_NAME).orEmpty()
                val reason = intent.getStringExtra(EXTRA_REASON).orEmpty()
                val severity = intent.getStringExtra(EXTRA_SEVERITY).orEmpty().ifBlank { "HIGH" }
                val expiresAt = intent.getLongExtra(EXTRA_EXPIRES_AT, now + 45_000L)
                val (snap, status) = InternetCallStateMachine.acceptIncoming(
                    currentSnapshot, callId, room, reason, severity, expiresAt, now,
                )
                if (status == "accepted") {
                    currentSnapshot = snap
                    lastCallNote = ""
                    val notif = buildIncomingNotification(this, snap)
                    startForegroundCompat(NOTIFICATION_ID, notif, InternetCallFgsPolicy.FgsMode.PHONE_CALL)
                }
            }
            ACTION_ANSWER -> {
                val micGranted = ContextCompat.checkSelfPermission(
                    this, Manifest.permission.RECORD_AUDIO,
                ) == PackageManager.PERMISSION_GRANTED
                val mode = InternetCallFgsPolicy.modeFor(ACTION_ANSWER, micGranted)
                val (next, ok) = InternetCallStateMachine.transition(
                    currentSnapshot, InternetCallStateMachine.State.CONNECTING, now,
                )
                if (ok) {
                    currentSnapshot = next
                    lastCallNote = if (micGranted) "" else "mic_permission_required"
                    startForegroundCompat(NOTIFICATION_ID, buildOngoingNotification(this, next, micGranted), mode)
                }
            }
            ACTION_DECLINE -> {
                val (next, _) = InternetCallStateMachine.transition(
                    currentSnapshot, InternetCallStateMachine.State.DECLINED, now, "user_declined",
                )
                currentSnapshot = next
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_MISSED -> {
                val (next, ok) = InternetCallStateMachine.checkExpired(currentSnapshot, now)
                if (ok) {
                    currentSnapshot = next
                    postMissedNotification(this, next)
                }
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_END, ACTION_EMERGENCY_STOP -> {
                val reason = if (intent.action == ACTION_EMERGENCY_STOP) "emergency_stop" else "user_ended"
                val target = if (currentSnapshot.state == InternetCallStateMachine.State.RINGING) {
                    InternetCallStateMachine.State.CANCELLED
                } else {
                    InternetCallStateMachine.State.ENDED
                }
                val (next, _) = InternetCallStateMachine.transition(currentSnapshot, target, now, reason)
                currentSnapshot = next
                lastCallNote = ""
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    private fun startForegroundCompat(id: Int, notification: Notification, mode: InternetCallFgsPolicy.FgsMode) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val mask = InternetCallFgsPolicy.serviceTypeMask(mode, Build.VERSION.SDK_INT)
            startForeground(id, notification, mask)
        } else {
            startForeground(id, notification)
        }
    }

    companion object {
        const val CHANNEL_CALLS = "astra_internet_calls"
        const val CHANNEL_MISSED = "astra_missed_calls"
        const val NOTIFICATION_ID = 4501
        const val MISSED_NOTIFICATION_ID = 4502

        const val ACTION_INCOMING = "com.jarvis.phone.ICALL_INCOMING"
        const val ACTION_ANSWER = "com.jarvis.phone.ICALL_ANSWER"
        const val ACTION_DECLINE = "com.jarvis.phone.ICALL_DECLINE"
        const val ACTION_MISSED = "com.jarvis.phone.ICALL_MISSED"
        const val ACTION_END = "com.jarvis.phone.ICALL_END"
        const val ACTION_EMERGENCY_STOP = "com.jarvis.phone.ICALL_STOP"

        const val EXTRA_CALL_ID = "call_id"
        const val EXTRA_ROOM_NAME = "room_name"
        const val EXTRA_REASON = "reason"
        const val EXTRA_SEVERITY = "severity"
        const val EXTRA_EXPIRES_AT = "expires_at"

        @Volatile
        internal var lastCallNote: String = ""

        /** Posts an incoming CallStyle notification WITHOUT starting a microphone FGS. */
        fun postIncomingNotificationOnly(
            context: Context,
            callId: String,
            room: String,
            reason: String,
            severity: String = "HIGH",
            expiresAt: Long = System.currentTimeMillis() + 45_000L,
        ): Boolean {
            ensureChannels(context)
            val now = System.currentTimeMillis()
            val (snap, status) = InternetCallStateMachine.acceptIncoming(
                currentSnapshot, callId, room, reason, severity, expiresAt, now,
            )
            if (status != "accepted") return false
            currentSnapshot = snap
            val nm = context.getSystemService(NotificationManager::class.java) ?: return false
            nm.notify(NOTIFICATION_ID, buildIncomingNotification(context, snap))
            return true
        }

        @Volatile
        internal var currentSnapshot = InternetCallStateMachine.Snapshot()

        private fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHANNEL_CALLS) == null) {
                val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                val ch = NotificationChannel(
                    CHANNEL_CALLS,
                    "ASTRA Incoming Calls",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Internet voice calls from ASTRA"
                    enableVibration(true)
                    setSound(
                        ringtone,
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build(),
                    )
                }
                nm.createNotificationChannel(ch)
            }
            if (nm.getNotificationChannel(CHANNEL_MISSED) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_MISSED, "ASTRA Missed Calls", NotificationManager.IMPORTANCE_DEFAULT),
                )
            }
        }

        private fun servicePending(context: Context, action: String, reqCode: Int): PendingIntent =
            PendingIntent.getService(
                context,
                reqCode,
                Intent(context, InternetCallService::class.java).apply { this.action = action },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

        private fun buildIncomingNotification(
            context: Context,
            snap: InternetCallStateMachine.Snapshot,
        ): Notification {
            val caller = Person.Builder().setName("ASTRA").setImportant(true).build()
            val answerPi = servicePending(context, ACTION_ANSWER, 101)
            val declinePi = servicePending(context, ACTION_DECLINE, 102)
            val builder = NotificationCompat.Builder(context, CHANNEL_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_incoming)
                .setContentTitle("ASTRA")
                .setContentText(snap.reason.ifBlank { "Incoming internet voice call" })
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setOngoing(true)
                .setAutoCancel(false)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, answerPi))

            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
            if (launchIntent != null) {
                val contentPi = PendingIntent.getActivity(
                    context,
                    103,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                builder.setContentIntent(contentPi)
                val nm = context.getSystemService(NotificationManager::class.java)
                val canFullScreen = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
                    (nm?.canUseFullScreenIntent() == true)
                if (canFullScreen) {
                    builder.setFullScreenIntent(contentPi, true)
                }
            }
            return builder.build()
        }

        private fun buildOngoingNotification(
            context: Context,
            snap: InternetCallStateMachine.Snapshot,
            micGranted: Boolean = true,
        ): Notification {
            val caller = Person.Builder().setName("ASTRA").setImportant(true).build()
            val endPi = servicePending(context, ACTION_END, 104)
            val statusText = if (micGranted) {
                "Internet call · ${snap.state.wire}"
            } else {
                "Internet call · allow microphone to talk"
            }
            return NotificationCompat.Builder(context, CHANNEL_CALLS)
                .setSmallIcon(android.R.drawable.sym_call_outgoing)
                .setContentTitle("ASTRA")
                .setContentText(statusText)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true)
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(caller, endPi))
                .build()
        }

        private fun postMissedNotification(
            context: Context,
            snap: InternetCallStateMachine.Snapshot,
        ) {
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            val notif = NotificationCompat.Builder(context, CHANNEL_MISSED)
                .setSmallIcon(android.R.drawable.sym_call_missed)
                .setContentTitle("Missed call from ASTRA")
                .setContentText(snap.reason.ifBlank { "Unanswered internet voice call." })
                .setAutoCancel(true)
                .build()
            nm.notify(MISSED_NOTIFICATION_ID, notif)
        }
    }
}

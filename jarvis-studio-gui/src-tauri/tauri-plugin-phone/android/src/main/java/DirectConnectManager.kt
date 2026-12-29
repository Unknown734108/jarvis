package com.jarvis.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.ContactsContract
import android.telecom.TelecomManager
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import app.tauri.plugin.JSObject
import java.util.Locale
import org.json.JSONArray

/**
 * Native Android implementation of ASTRA Direct Connect.
 *
 * Uses supported Android Telecom/Telephony APIs only:
 *   - API 31+ (including Android 16 / One UI 8): TelephonyCallback.CallStateListener
 *   - API 24–30: PhoneStateListener fallback
 *   - Outgoing verification: TelecomManager.isInCall polling (adapted from OpenDroid, Apache-2.0)
 *
 * Explicitly does NOT claim access to private call audio or unrestricted interception.
 */
internal object DirectConnectManager {

    private val tracker = DirectConnectCore.Tracker()
    @Volatile private var listening = false
    @Volatile private var telephonyCallback: Any? = null
    @Volatile private var legacyListener: PhoneStateListener? = null

    private const val CALL_VERIFY_TIMEOUT_MS = 4_000L
    private const val CALL_VERIFY_POLL_MS = 250L
    private const val PERMISSION_REQUEST_CODE = 124

    private fun granted(ctx: Context, perm: String): Boolean =
        ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED

    private fun res(ok: Boolean, summary: String, code: String = if (ok) "ok" else "action_failed") =
        JSObject().apply {
            put("ok", ok)
            put("summary", summary)
            put("code", code)
        }

    fun isDefaultDialer(ctx: Context): Boolean = try {
        val tm = ctx.getSystemService(TelecomManager::class.java)
        tm?.defaultDialerPackage == ctx.packageName
    } catch (_: Exception) {
        false
    }

    fun capabilities(ctx: Context): DirectConnectCore.Capabilities =
        DirectConnectCore.computeCapabilities(
            sdkInt = Build.VERSION.SDK_INT,
            hasReadPhoneState = granted(ctx, Manifest.permission.READ_PHONE_STATE),
            hasReadCallLog = granted(ctx, Manifest.permission.READ_CALL_LOG),
            hasReadContacts = granted(ctx, Manifest.permission.READ_CONTACTS),
            hasAnswerPhoneCalls = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                granted(ctx, Manifest.permission.ANSWER_PHONE_CALLS),
            hasCallPhone = granted(ctx, Manifest.permission.CALL_PHONE),
            isDefaultDialer = isDefaultDialer(ctx),
        )

    /** True if Telecom currently reports an active call (returns false if permission missing). */
    @SuppressLint("MissingPermission")
    fun isCallInProgress(ctx: Context): Boolean {
        if (!granted(ctx, Manifest.permission.READ_PHONE_STATE)) return false
        return try {
            ctx.getSystemService(TelecomManager::class.java)?.isInCall == true
        } catch (_: SecurityException) {
            false
        }
    }

    /**
     * Poll TelecomManager.isInCall to verify an outgoing call actually started.
     * Pattern adapted from OpenDroid CallFlowVerifier.kt (Apache-2.0).
     */
    fun awaitNewCallStarted(ctx: Context, wasAlreadyInProgress: Boolean): Boolean {
        if (wasAlreadyInProgress || !granted(ctx, Manifest.permission.READ_PHONE_STATE)) return false
        val deadline = SystemClock.elapsedRealtime() + CALL_VERIFY_TIMEOUT_MS
        while (SystemClock.elapsedRealtime() < deadline) {
            if (isCallInProgress(ctx)) return true
            try {
                Thread.sleep(CALL_VERIFY_POLL_MS)
            } catch (_: InterruptedException) {
                return false
            }
        }
        return false
    }

    private fun resolveCallerName(ctx: Context, number: String): String {
        if (number.isBlank() || !granted(ctx, Manifest.permission.READ_CONTACTS)) return ""
        return try {
            val uri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(number),
            )
            ctx.contentResolver.query(
                uri,
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME),
                null,
                null,
                null,
            )?.use { c -> if (c.moveToFirst()) c.getString(0).orEmpty() else "" }.orEmpty()
        } catch (_: Exception) {
            ""
        }
    }

    @SuppressLint("MissingPermission")
    fun ensureListening(ctx: Context) {
        if (listening || !granted(ctx, Manifest.permission.READ_PHONE_STATE)) return
        val tm = ctx.getSystemService(TelephonyManager::class.java) ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                    override fun onCallStateChanged(state: Int) {
                        val phase = DirectConnectCore.phaseFromTelephonyState(state)
                        tracker.update(phase)
                    }
                }
                tm.registerTelephonyCallback(ctx.mainExecutor, cb)
                telephonyCallback = cb
            } else {
                @Suppress("DEPRECATION")
                val listener = object : PhoneStateListener() {
                    @Deprecated("Deprecated in Java")
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        val phase = DirectConnectCore.phaseFromTelephonyState(state)
                        val num = phoneNumber.orEmpty()
                        val name = if (num.isNotBlank()) resolveCallerName(ctx, num) else ""
                        tracker.update(phase, num, name)
                    }
                }
                @Suppress("DEPRECATION")
                tm.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
                legacyListener = listener
            }
            listening = true
        } catch (_: SecurityException) {
            listening = false
        }
    }

    fun handleAction(act: Activity, action: String): JSObject =
        when (action.trim().lowercase(Locale.ROOT)) {
            "status", "" -> statusResponse(act)
            "answer" -> answerCall(act)
            "reject" -> rejectCall(act)
            "request_permissions" -> requestPermissions(act)
            else -> res(false, "I don't know the call action '$action'.", "unknown_action")
        }

    private fun statusResponse(ctx: Context): JSObject {
        ensureListening(ctx)
        val caps = capabilities(ctx)
        val inCall = isCallInProgress(ctx)
        if (caps.canDetectState && !inCall && tracker.snapshot().phase == DirectConnectCore.CallPhase.OFFHOOK) {
            tracker.update(DirectConnectCore.CallPhase.IDLE)
        } else if (inCall && tracker.snapshot().phase == DirectConnectCore.CallPhase.IDLE) {
            tracker.update(DirectConnectCore.CallPhase.OFFHOOK)
        }
        val snap = tracker.snapshot()
        val label = when (snap.phase) {
            DirectConnectCore.CallPhase.RINGING ->
                if (snap.displayName.isNotBlank()) "Incoming call from ${snap.displayName}."
                else "Incoming call."
            DirectConnectCore.CallPhase.OFFHOOK -> "A call is currently active."
            DirectConnectCore.CallPhase.IDLE -> "No active call."
            DirectConnectCore.CallPhase.UNKNOWN -> "Call state unavailable."
        }
        return res(true, label).apply {
            put("seq", snap.seq)
            put("state", snap.phase.name.lowercase(Locale.ROOT))
            put("displayName", snap.displayName)
            put("numberMasked", DirectConnectCore.maskNumber(snap.number))
            put("startedAtMs", snap.startedAtMs)
            put("updatedAtMs", snap.updatedAtMs)
            put("listening", listening)
            put(
                "capabilities",
                JSObject().apply {
                    put("canDetectState", caps.canDetectState)
                    put("canReadCallerNumber", caps.canReadCallerNumber)
                    put("canResolveContacts", caps.canResolveContacts)
                    put("canAnswerOrReject", caps.canAnswerOrReject)
                    put("canPlaceDirectCall", caps.canPlaceDirectCall)
                    put("isDefaultDialer", caps.isDefaultDialer)
                    put("supportsCallAudioRecording", false)
                },
            )
            val arr = JSONArray()
            snap.history.forEach { ev ->
                arr.put(
                    JSObject().apply {
                        put("seq", ev.seq)
                        put("state", ev.phase.name.lowercase(Locale.ROOT))
                        put("numberMasked", ev.number)
                        put("displayName", ev.displayName)
                        put("timestampMs", ev.timestampMs)
                    },
                )
            }
            put("history", arr)
        }
    }

    @SuppressLint("MissingPermission")
    private fun answerCall(ctx: Context): JSObject {
        val caps = capabilities(ctx)
        val snap = tracker.snapshot()
        if (!caps.canAnswerOrReject) {
            return res(
                false,
                "Answering calls requires the Answer Phone Calls permission (or default dialer role).",
                "needs_permission",
            )
        }
        if (snap.phase != DirectConnectCore.CallPhase.RINGING) {
            return res(false, "There is no incoming ringing call to answer.", "no_ringing_call")
        }
        return try {
            val tm = ctx.getSystemService(TelecomManager::class.java)
                ?: return res(false, "Telecom service is unavailable.", "unsupported")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                @Suppress("DEPRECATION")
                tm.acceptRingingCall()
                res(true, "Accepted the incoming call.")
            } else {
                res(false, "Answering calls programmatically requires Android 8+.", "unsupported")
            }
        } catch (e: SecurityException) {
            res(false, "Android refused to answer the call: ${e.message}", "permission_denied")
        }
    }

    @SuppressLint("MissingPermission")
    private fun rejectCall(ctx: Context): JSObject {
        val caps = capabilities(ctx)
        if (!caps.canAnswerOrReject) {
            return res(
                false,
                "Ending or rejecting calls requires the Answer Phone Calls permission (or default dialer role).",
                "needs_permission",
            )
        }
        return try {
            val tm = ctx.getSystemService(TelecomManager::class.java)
                ?: return res(false, "Telecom service is unavailable.", "unsupported")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                @Suppress("DEPRECATION")
                val ended = tm.endCall()
                if (ended) res(true, "Call ended.")
                else res(false, "Android reported there was no call to end.", "not_ended")
            } else {
                res(false, "Ending calls programmatically requires Android 9+.", "unsupported")
            }
        } catch (e: SecurityException) {
            res(false, "Android refused to end the call: ${e.message}", "permission_denied")
        }
    }

    private fun requestPermissions(act: Activity): JSObject {
        val wanted = buildList {
            if (!granted(act, Manifest.permission.READ_PHONE_STATE)) {
                add(Manifest.permission.READ_PHONE_STATE)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !granted(act, Manifest.permission.ANSWER_PHONE_CALLS)
            ) {
                add(Manifest.permission.ANSWER_PHONE_CALLS)
            }
            if (!granted(act, Manifest.permission.READ_CONTACTS)) {
                add(Manifest.permission.READ_CONTACTS)
            }
        }
        if (wanted.isEmpty()) {
            ensureListening(act)
            return res(true, "Direct Connect permissions are already granted.")
        }
        act.runOnUiThread {
            ActivityCompat.requestPermissions(act, wanted.toTypedArray(), PERMISSION_REQUEST_CODE)
        }
        return res(true, "Requested Direct Connect permissions: ${wanted.joinToString(", ")}.")
    }
}

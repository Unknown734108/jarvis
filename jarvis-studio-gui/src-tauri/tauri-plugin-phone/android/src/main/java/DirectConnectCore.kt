package com.jarvis.phone

/**
 * Pure-Kotlin core for ASTRA Direct Connect (same-device calling awareness).
 *
 * Kept free of Android framework dependencies so every state transition,
 * capability decision, and history bound is unit-testable on the JVM.
 *
 * Privacy invariant: never stores call audio, transcripts, or secrets.
 */
internal object DirectConnectCore {

    enum class CallPhase {
        IDLE,
        RINGING,
        OFFHOOK,
        UNKNOWN,
    }

    data class Capabilities(
        val canDetectState: Boolean,
        val canReadCallerNumber: Boolean,
        val canResolveContacts: Boolean,
        val canAnswerOrReject: Boolean,
        val canPlaceDirectCall: Boolean,
        val isDefaultDialer: Boolean,
        val supportsCallAudioRecording: Boolean = false,
    )

    data class CallEvent(
        val seq: Int,
        val phase: CallPhase,
        val number: String,
        val displayName: String,
        val timestampMs: Long,
    )

    data class Snapshot(
        val seq: Int,
        val phase: CallPhase,
        val number: String,
        val displayName: String,
        val startedAtMs: Long,
        val updatedAtMs: Long,
        val history: List<CallEvent>,
    )

    private const val MAX_HISTORY = 20

    fun normalizeNumber(raw: String?): String =
        raw.orEmpty().replace(Regex("[\\s\\-()]"), "").trim()

    fun maskNumber(raw: String): String {
        val clean = normalizeNumber(raw)
        if (clean.length <= 4) return clean
        return "*".repeat(clean.length - 4) + clean.takeLast(4)
    }

    fun phaseFromTelephonyState(state: Int): CallPhase = when (state) {
        0 -> CallPhase.IDLE      // TelephonyManager.CALL_STATE_IDLE
        1 -> CallPhase.RINGING   // TelephonyManager.CALL_STATE_RINGING
        2 -> CallPhase.OFFHOOK   // TelephonyManager.CALL_STATE_OFFHOOK
        else -> CallPhase.UNKNOWN
    }

    fun computeCapabilities(
        sdkInt: Int,
        hasReadPhoneState: Boolean,
        hasReadCallLog: Boolean,
        hasReadContacts: Boolean,
        hasAnswerPhoneCalls: Boolean,
        hasCallPhone: Boolean,
        isDefaultDialer: Boolean,
    ): Capabilities = Capabilities(
        canDetectState = hasReadPhoneState,
        // Android 9+ (API 28) restricts incoming number delivery unless READ_CALL_LOG or default dialer.
        canReadCallerNumber = isDefaultDialer || (hasReadPhoneState && (sdkInt < 28 || hasReadCallLog)),
        canResolveContacts = hasReadContacts,
        // acceptRingingCall / endCall require ANSWER_PHONE_CALLS on API 26+ / 28+.
        canAnswerOrReject = isDefaultDialer || (sdkInt >= 28 && hasAnswerPhoneCalls),
        canPlaceDirectCall = hasCallPhone,
        isDefaultDialer = isDefaultDialer,
        supportsCallAudioRecording = false,
    )

    fun canAnswer(phase: CallPhase, caps: Capabilities): Boolean =
        phase == CallPhase.RINGING && caps.canAnswerOrReject

    fun canReject(phase: CallPhase, caps: Capabilities): Boolean =
        (phase == CallPhase.RINGING || phase == CallPhase.OFFHOOK) && caps.canAnswerOrReject

    /**
     * Stateful tracker using a monotonic `seq` counter (matches ASTRA's reliable
     * native -> JS polling contract).
     */
    class Tracker {
        private var seq = 0
        private var phase = CallPhase.IDLE
        private var number = ""
        private var displayName = ""
        private var startedAtMs = 0L
        private var updatedAtMs = 0L
        private val history = ArrayDeque<CallEvent>()

        @Synchronized
        fun update(
            nextPhase: CallPhase,
            rawNumber: String = "",
            resolvedName: String = "",
            nowMs: Long = System.currentTimeMillis(),
        ): Snapshot {
            val cleanNumber = normalizeNumber(rawNumber).ifEmpty {
                if (nextPhase == CallPhase.IDLE) "" else number
            }
            val cleanName = resolvedName.trim().ifEmpty {
                if (nextPhase == CallPhase.IDLE) "" else displayName
            }
            val changed = nextPhase != phase ||
                (cleanNumber.isNotEmpty() && cleanNumber != number) ||
                (cleanName.isNotEmpty() && cleanName != displayName)

            if (changed) {
                seq += 1
                if (phase == CallPhase.IDLE && (nextPhase == CallPhase.RINGING || nextPhase == CallPhase.OFFHOOK)) {
                    startedAtMs = nowMs
                } else if (nextPhase == CallPhase.IDLE) {
                    startedAtMs = 0L
                }
                phase = nextPhase
                number = cleanNumber
                displayName = cleanName
                updatedAtMs = nowMs

                history.addLast(
                    CallEvent(
                        seq = seq,
                        phase = phase,
                        number = maskNumber(number),
                        displayName = displayName,
                        timestampMs = nowMs,
                    ),
                )
                while (history.size > MAX_HISTORY) history.removeFirst()
            }
            return snapshot()
        }

        @Synchronized
        fun snapshot(): Snapshot = Snapshot(
            seq = seq,
            phase = phase,
            number = number,
            displayName = displayName,
            startedAtMs = startedAtMs,
            updatedAtMs = updatedAtMs,
            history = history.toList().reversed(),
        )
    }
}

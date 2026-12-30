package com.jarvis.phone

/**
 * Canonical 11-state Android Internet AI Call lifecycle (Phase 5 Gap 1).
 * Pure JVM testable state machine enforcing:
 *   - Duplicate incoming call suppression
 *   - Expiration -> missed
 *   - Never transitions ringing -> connected without explicit media proof
 *   - Terminal states (declined, missed, cancelled, ended, failed) are immutable
 */
internal object InternetCallStateMachine {
    enum class State(val wire: String) {
        IDLE("idle"),
        INITIATING("initiating"),
        RINGING("ringing"),
        CONNECTING("connecting"),
        CONNECTED("connected"),
        DECLINED("declined"),
        MISSED("missed"),
        CANCELLED("cancelled"),
        RECONNECTING("reconnecting"),
        ENDED("ended"),
        FAILED("failed");

        val isTerminal: Boolean
            get() = this == DECLINED || this == MISSED || this == CANCELLED || this == ENDED || this == FAILED
    }

    data class Snapshot(
        val callId: String = "",
        val roomName: String = "",
        val reason: String = "",
        val severity: String = "HIGH",
        val state: State = State.IDLE,
        val expiresAtMs: Long = 0L,
        val connectedAtMs: Long = 0L,
        val endedAtMs: Long = 0L,
        val endReason: String = "",
        val muted: Boolean = false,
        val speakerOn: Boolean = false,
    )

    private val VALID: Map<State, Set<State>> = mapOf(
        State.IDLE to setOf(State.INITIATING, State.RINGING),
        State.INITIATING to setOf(State.RINGING, State.CONNECTING, State.CANCELLED, State.FAILED, State.MISSED),
        State.RINGING to setOf(State.CONNECTING, State.DECLINED, State.MISSED, State.CANCELLED, State.FAILED),
        State.CONNECTING to setOf(State.CONNECTED, State.RECONNECTING, State.CANCELLED, State.ENDED, State.FAILED),
        State.CONNECTED to setOf(State.RECONNECTING, State.ENDED, State.CANCELLED, State.FAILED),
        State.RECONNECTING to setOf(State.CONNECTED, State.ENDED, State.CANCELLED, State.FAILED),
        State.DECLINED to emptySet(),
        State.MISSED to emptySet(),
        State.CANCELLED to emptySet(),
        State.ENDED to emptySet(),
        State.FAILED to emptySet(),
    )

    fun canTransition(from: State, to: State): Boolean =
        from == to || (VALID[from]?.contains(to) == true)

    fun acceptIncoming(
        current: Snapshot,
        callId: String,
        roomName: String,
        reason: String,
        severity: String,
        expiresAtMs: Long,
        nowMs: Long,
    ): Pair<Snapshot, String> {
        if (callId.isBlank() || roomName.isBlank()) return current to "invalid_call_payload"
        if (nowMs >= expiresAtMs) return current to "expired_push_ignored"
        if (current.callId == callId && !current.state.isTerminal) return current to "duplicate_call_ignored"
        if (!current.state.isTerminal && current.state != State.IDLE) return current to "busy_another_call_active"
        return Snapshot(
            callId = callId,
            roomName = roomName,
            reason = reason.take(160),
            severity = severity,
            state = State.RINGING,
            expiresAtMs = expiresAtMs,
        ) to "accepted"
    }

    fun transition(
        current: Snapshot,
        next: State,
        nowMs: Long,
        endReason: String = "",
    ): Pair<Snapshot, Boolean> {
        if (!canTransition(current.state, next)) return current to false
        val updated = current.copy(
            state = next,
            connectedAtMs = if (next == State.CONNECTED && current.connectedAtMs == 0L) nowMs else current.connectedAtMs,
            endedAtMs = if (next.isTerminal) nowMs else current.endedAtMs,
            endReason = if (endReason.isNotBlank()) endReason else current.endReason,
        )
        return updated to true
    }

    fun checkExpired(current: Snapshot, nowMs: Long): Pair<Snapshot, Boolean> {
        if (current.state == State.RINGING && current.expiresAtMs > 0L && nowMs >= current.expiresAtMs) {
            return transition(current, State.MISSED, nowMs, "unanswered")
        }
        return current to false
    }
}

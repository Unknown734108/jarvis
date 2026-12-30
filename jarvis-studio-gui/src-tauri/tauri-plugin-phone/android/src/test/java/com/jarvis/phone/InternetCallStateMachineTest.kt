package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InternetCallStateMachineTest {

    @Test
    fun acceptsValidIncomingAndRejectsDuplicatesAndExpiredPushes() {
        val now = 1_000_000L
        val (ringing, status) = InternetCallStateMachine.acceptIncoming(
            InternetCallStateMachine.Snapshot(),
            callId = "ic1",
            roomName = "astra-ic1",
            reason = "Critical alert",
            severity = "CRITICAL",
            expiresAtMs = now + 45_000L,
            nowMs = now,
        )
        assertEquals("accepted", status)
        assertEquals(InternetCallStateMachine.State.RINGING, ringing.state)

        val (_, dup) = InternetCallStateMachine.acceptIncoming(
            ringing, "ic1", "astra-ic1", "Dup", "CRITICAL", now + 45_000L, now + 1_000L,
        )
        assertEquals("duplicate_call_ignored", dup)

        val (_, expired) = InternetCallStateMachine.acceptIncoming(
            InternetCallStateMachine.Snapshot(), "ic2", "astra-ic2", "Old", "HIGH", now - 1000L, now,
        )
        assertEquals("expired_push_ignored", expired)
    }

    @Test
    fun enforcesMediaConnectedGateAndTerminalImmutability() {
        val now = 1_000_000L
        val (ringing, _) = InternetCallStateMachine.acceptIncoming(
            InternetCallStateMachine.Snapshot(), "ic1", "astra-ic1", "Test", "HIGH", now + 45_000L, now,
        )
        // Must NOT jump straight to CONNECTED without CONNECTING/media proof.
        val (_, illegal) = InternetCallStateMachine.transition(
            ringing, InternetCallStateMachine.State.CONNECTED, now + 1_000L,
        )
        assertFalse(illegal)

        val (connecting, ok1) = InternetCallStateMachine.transition(
            ringing, InternetCallStateMachine.State.CONNECTING, now + 1_000L,
        )
        assertTrue(ok1)
        val (connected, ok2) = InternetCallStateMachine.transition(
            connecting, InternetCallStateMachine.State.CONNECTED, now + 2_000L,
        )
        assertTrue(ok2)
        val (reconn, ok3) = InternetCallStateMachine.transition(
            connected, InternetCallStateMachine.State.RECONNECTING, now + 5_000L,
        )
        assertTrue(ok3)
        val (ended, ok4) = InternetCallStateMachine.transition(
            reconn, InternetCallStateMachine.State.ENDED, now + 8_000L, "user_ended",
        )
        assertTrue(ok4)

        val (_, afterEnd) = InternetCallStateMachine.transition(
            ended, InternetCallStateMachine.State.CONNECTED, now + 9_000L,
        )
        assertFalse(afterEnd)
    }

    @Test
    fun expiresUnansweredRingingCallAsMissed() {
        val now = 1_000_000L
        val (ringing, _) = InternetCallStateMachine.acceptIncoming(
            InternetCallStateMachine.Snapshot(), "ic9", "astra-ic9", "Wake", "HIGH", now + 10_000L, now,
        )
        val (missed, expired) = InternetCallStateMachine.checkExpired(ringing, now + 15_000L)
        assertTrue(expired)
        assertEquals(InternetCallStateMachine.State.MISSED, missed.state)
        assertEquals("unanswered", missed.endReason)
    }
}

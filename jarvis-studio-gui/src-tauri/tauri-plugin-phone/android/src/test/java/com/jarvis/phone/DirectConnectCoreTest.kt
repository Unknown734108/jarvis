package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DirectConnectCoreTest {

    @Test
    fun normalizesAndMasksNumbers() {
        assertEquals("+919876543210", DirectConnectCore.normalizeNumber("+91 (9876) 543-210"))
        assertEquals("*********3210", DirectConnectCore.maskNumber("+919876543210"))
        assertEquals("1234", DirectConnectCore.maskNumber("1234"))
    }

    @Test
    fun computesAndroid16CapabilitiesHonesty() {
        val noPerms = DirectConnectCore.computeCapabilities(
            sdkInt = 36,
            hasReadPhoneState = false,
            hasReadCallLog = false,
            hasReadContacts = false,
            hasAnswerPhoneCalls = false,
            hasCallPhone = false,
            isDefaultDialer = false,
        )
        assertFalse(noPerms.canDetectState)
        assertFalse(noPerms.canReadCallerNumber)
        assertFalse(noPerms.canAnswerOrReject)
        assertFalse(noPerms.supportsCallAudioRecording)

        val granted = DirectConnectCore.computeCapabilities(
            sdkInt = 36,
            hasReadPhoneState = true,
            hasReadCallLog = false,
            hasReadContacts = true,
            hasAnswerPhoneCalls = true,
            hasCallPhone = true,
            isDefaultDialer = false,
        )
        assertTrue(granted.canDetectState)
        assertFalse(granted.canReadCallerNumber) // API 28+ needs READ_CALL_LOG or default dialer
        assertTrue(granted.canAnswerOrReject)
        assertTrue(granted.canPlaceDirectCall)
        assertFalse(granted.supportsCallAudioRecording)
    }

    @Test
    fun tracksMonotonicSequenceAndMasksHistory() {
        val tracker = DirectConnectCore.Tracker()
        val s1 = tracker.update(DirectConnectCore.CallPhase.RINGING, "+91 98765 43210", "Mom", 1000L)
        assertEquals(1, s1.seq)
        assertEquals(DirectConnectCore.CallPhase.RINGING, s1.phase)
        assertEquals(1000L, s1.startedAtMs)
        assertEquals("*********3210", s1.history.first().number)

        val s2 = tracker.update(DirectConnectCore.CallPhase.OFFHOOK, nowMs = 5000L)
        assertEquals(2, s2.seq)
        assertEquals(1000L, s2.startedAtMs)
        assertEquals("Mom", s2.displayName)

        val s3 = tracker.update(DirectConnectCore.CallPhase.IDLE, nowMs = 10000L)
        assertEquals(3, s3.seq)
        assertEquals(0L, s3.startedAtMs)
        assertEquals("", s3.displayName)
        assertEquals(3, s3.history.size)
    }
}

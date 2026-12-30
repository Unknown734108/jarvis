package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Test

class InternetCallFgsPolicyTest {
    @Test
    fun `incoming ringing call never claims microphone FGS type`() {
        assertEquals(
            InternetCallFgsPolicy.FgsMode.PHONE_CALL,
            InternetCallFgsPolicy.modeFor(InternetCallService.ACTION_INCOMING, micGranted = true),
        )
        assertEquals(
            InternetCallFgsPolicy.FgsMode.PHONE_CALL,
            InternetCallFgsPolicy.modeFor(InternetCallService.ACTION_INCOMING, micGranted = false),
        )
    }

    @Test
    fun `answered call claims microphone only when permission is granted`() {
        assertEquals(
            InternetCallFgsPolicy.FgsMode.MICROPHONE,
            InternetCallFgsPolicy.modeFor(InternetCallService.ACTION_ANSWER, micGranted = true),
        )
        assertEquals(
            InternetCallFgsPolicy.FgsMode.PHONE_CALL,
            InternetCallFgsPolicy.modeFor(InternetCallService.ACTION_ANSWER, micGranted = false),
        )
    }

    @Test
    fun `terminal actions stop foreground service`() {
        for (action in listOf(
            InternetCallService.ACTION_DECLINE,
            InternetCallService.ACTION_MISSED,
            InternetCallService.ACTION_END,
            InternetCallService.ACTION_EMERGENCY_STOP,
        )) {
            assertEquals(action, InternetCallFgsPolicy.FgsMode.STOP, InternetCallFgsPolicy.modeFor(action, true))
        }
    }
}

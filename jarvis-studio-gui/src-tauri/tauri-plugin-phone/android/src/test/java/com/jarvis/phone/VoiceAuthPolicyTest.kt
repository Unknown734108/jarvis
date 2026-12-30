package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin

class VoiceAuthPolicyTest {

    private fun sineWave(durationSec: Double = 1.5, amp: Double = 0.25, freqHz: Double = 220.0): ShortArray {
        val n = (VoiceAuthPolicy.SAMPLE_RATE_HZ * durationSec).toInt()
        return ShortArray(n) { i ->
            (sin(2.0 * PI * freqHz * i / VoiceAuthPolicy.SAMPLE_RATE_HZ) * amp * 32767.0).toInt().toShort()
        }
    }

    @Test
    fun qualityChecksRejectShortQuietAndClippedAudio() {
        assertFalse(VoiceAuthPolicy.checkAudioQuality(sineWave(0.5)).acceptable)
        assertFalse(VoiceAuthPolicy.checkAudioQuality(sineWave(1.5, amp = 0.002)).acceptable)
        val clipped = ShortArray(24_000) { 32767 }
        assertFalse(VoiceAuthPolicy.checkAudioQuality(clipped).acceptable)
        assertTrue(VoiceAuthPolicy.checkAudioQuality(sineWave(1.5, amp = 0.2)).acceptable)
    }

    @Test
    fun classifyOwnerGuestAndUnknownCorrectly() {
        val ownerVec = floatArrayOf(1f, 0f, 0f, 0f)
        val guestVec = floatArrayOf(0f, 1f, 0f, 0f)
        val profiles = listOf(
            VoiceAuthPolicy.EnrolledProfile("owner", VoiceAuthPolicy.Role.OWNER, "Owner", ownerVec),
            VoiceAuthPolicy.EnrolledProfile("g1", VoiceAuthPolicy.Role.GUEST, "Alex", guestVec),
        )
        val ownerHit = VoiceAuthPolicy.classify(floatArrayOf(0.95f, 0.05f, 0f, 0f), profiles)
        assertEquals(VoiceAuthPolicy.Role.OWNER, ownerHit.role)
        assertEquals(VoiceAuthPolicy.OWNER_GREETING, ownerHit.greeting)

        val guestHit = VoiceAuthPolicy.classify(floatArrayOf(0.05f, 0.95f, 0f, 0f), profiles)
        assertEquals(VoiceAuthPolicy.Role.GUEST, guestHit.role)
        assertEquals("Alex", guestHit.label)

        val unknownHit = VoiceAuthPolicy.classify(floatArrayOf(0f, 0f, 1f, 0f), profiles)
        assertEquals(VoiceAuthPolicy.Role.UNKNOWN, unknownHit.role)
        assertEquals(VoiceAuthPolicy.UNKNOWN_GREETING, unknownHit.greeting)
    }

    @Test
    fun highRiskActionsAlwaysRequireDeviceAuth() {
        assertTrue(VoiceAuthPolicy.requiresDeviceAuth("payment"))
        assertTrue(VoiceAuthPolicy.requiresDeviceAuth("export_secrets"))
        assertTrue(VoiceAuthPolicy.requiresDeviceAuth("reset_voice_profile"))
        assertFalse(VoiceAuthPolicy.requiresDeviceAuth("get_time"))
    }

    @Test
    fun rateLimiterAppliesExponentialLockoutAfterThreeFailures() {
        val limiter = VoiceAuthPolicy.RateLimiter()
        assertEquals(0L, limiter.recordFailure(1000L))
        assertEquals(0L, limiter.recordFailure(2000L))
        val lock1 = limiter.recordFailure(3000L)
        assertEquals(15_000L, lock1)
        assertFalse(limiter.isAllowed(5000L))
        assertTrue(limiter.isAllowed(18_001L))
        limiter.recordSuccess()
        assertEquals(0, limiter.failures)
        assertTrue(limiter.isAllowed(18_002L))
    }

    @Test
    fun challengeExpiryAndFarFrrWork() {
        assertTrue(VoiceAuthPolicy.isChallengeValid("n1", "n1", 5000L, 4000L))
        assertFalse(VoiceAuthPolicy.isChallengeValid("n1", "n2", 5000L, 4000L))
        assertFalse(VoiceAuthPolicy.isChallengeValid("n1", "n1", 5000L, 6000L))

        val metrics = VoiceAuthPolicy.evaluateFarFrr(
            ownerScores = listOf(0.85f, 0.80f, 0.65f, 0.90f),
            impostorScores = listOf(0.30f, 0.75f, 0.40f, 0.50f),
            threshold = 0.72f,
        )
        assertEquals(0.25, metrics.frr, 0.001)
        assertEquals(0.25, metrics.far, 0.001)
    }

    @Test
    fun logMelFbankExtracts80BinsFiniteAndNormalized() {
        val feats = LogMelFbank.extract(sineWave(1.0, amp = 0.2), applyCmvn = true)
        assertTrue(feats.isNotEmpty())
        assertEquals(LogMelFbank.NUM_BINS, feats[0].size)
        for (frame in feats) {
            for (v in frame) {
                assertTrue("Feature value must be finite", v.isFinite())
            }
        }
        // CMVN mean per bin should be near zero
        val bin0Mean = feats.map { it[0].toDouble() }.average()
        assertEquals(0.0, bin0Mean, 1e-4)
    }
}

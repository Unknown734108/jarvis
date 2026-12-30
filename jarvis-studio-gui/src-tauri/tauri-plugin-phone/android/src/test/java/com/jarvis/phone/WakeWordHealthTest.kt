package com.jarvis.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeWordHealthTest {
    @Test
    fun `aborts cleanly after max consecutive inference errors`() {
        val health = WakeWordHealth(maxConsecutiveInferenceErrors = 3, zeroChunksDegradedThreshold = 5)
        health.onStarting("hey_astra.onnx")
        health.onAudioStarted(WakeAudioPolicy.SOURCE_VOICE_RECOGNITION)
        assertTrue(health.snapshot().isHealthy)

        assertFalse(health.onInferenceError("bad output tensor"))
        assertEquals(WakeWordHealth.STATE_DEGRADED, health.snapshot().state)
        assertFalse(health.snapshot().isHealthy)

        assertFalse(health.onInferenceError("bad output tensor"))
        assertTrue(health.onInferenceError("bad output tensor"))
        val snap = health.snapshot()
        assertEquals(WakeWordHealth.STATE_ERROR, snap.state)
        assertEquals(3, snap.consecutiveInferenceErrors)
        assertEquals(3, snap.totalInferenceErrors)
        assertTrue(snap.error.contains("3 consecutive"))
        assertFalse(snap.isHealthy)
    }

    @Test
    fun `inference success resets consecutive error streak and tracks peak score`() {
        val health = WakeWordHealth(maxConsecutiveInferenceErrors = 3, zeroChunksDegradedThreshold = 5)
        health.onStarting("hey_astra.onnx")
        health.onAudioStarted(WakeAudioPolicy.SOURCE_VOICE_RECOGNITION)
        assertFalse(health.onInferenceError("transient"))
        health.onInferenceOk(0.72f, capturing = false)
        health.onInferenceOk(0.41f, capturing = false)
        val snap = health.snapshot()
        assertEquals(WakeWordHealth.STATE_LISTENING, snap.state)
        assertEquals(0, snap.consecutiveInferenceErrors)
        assertEquals(1, snap.totalInferenceErrors)
        assertEquals(0.41f, snap.lastScore, 0.0001f)
        assertEquals(0.72f, snap.peakScore, 0.0001f)
    }

    @Test
    fun `flags muted mic after sustained zero PCM chunks and recovers on signal`() {
        val health = WakeWordHealth(maxConsecutiveInferenceErrors = 5, zeroChunksDegradedThreshold = 3)
        health.onStarting("hey_astra.onnx")
        health.onAudioStarted(WakeAudioPolicy.SOURCE_MIC)
        repeat(3) { health.onChunk(0f, allZero = true) }
        val degraded = health.snapshot()
        assertEquals(WakeWordHealth.STATE_DEGRADED, degraded.state)
        assertTrue(degraded.micMuted)
        assertFalse(degraded.isHealthy)

        health.onChunk(0.04f, allZero = false)
        val recovered = health.snapshot()
        assertEquals(WakeWordHealth.STATE_LISTENING, recovered.state)
        assertFalse(recovered.micMuted)
        assertTrue(recovered.isHealthy)
    }

    @Test
    fun `recoverable mic hiccup transitions to degraded and recovers on audio start`() {
        val health = WakeWordHealth()
        health.onStarting("hey_astra.onnx")
        health.onAudioStarted(WakeAudioPolicy.SOURCE_VOICE_RECOGNITION)
        health.onDegraded("microphone hiccup")
        assertEquals(WakeWordHealth.STATE_DEGRADED, health.snapshot().state)
        health.onAudioStarted(WakeAudioPolicy.SOURCE_MIC)
        assertEquals(WakeWordHealth.STATE_LISTENING, health.snapshot().state)
        assertEquals(WakeAudioPolicy.SOURCE_MIC, health.snapshot().audioSource)
    }

    @Test
    fun `audio policy prefers VOICE_RECOGNITION then MIC`() {
        assertEquals(
            listOf(WakeAudioPolicy.SOURCE_VOICE_RECOGNITION, WakeAudioPolicy.SOURCE_MIC),
            WakeAudioPolicy.preferredSources,
        )
    }

    @Test
    fun `asset policy picks hey_astra by default and flags missing ONNX files`() {
        val full = setOf("melspectrogram.onnx", "embedding_model.onnx", "hey_astra.onnx", "hey_jarvis.onnx")
        assertEquals("hey_astra.onnx", WakeAssetPolicy.selectWakeModel("astra", full))
        assertEquals("hey_astra.onnx", WakeAssetPolicy.selectWakeModel("both", full))
        assertEquals("hey_jarvis.onnx", WakeAssetPolicy.selectWakeModel("jarvis", full))
        assertTrue(WakeAssetPolicy.missingAssets("hey_astra.onnx", full).isEmpty())

        val partial = setOf("hey_astra.onnx")
        assertEquals(listOf("melspectrogram.onnx", "embedding_model.onnx"), WakeAssetPolicy.missingAssets("hey_astra.onnx", partial))
        assertNull(WakeAssetPolicy.selectWakeModel("astra", emptySet()))
    }

    @Test
    fun `pcm helpers distinguish silence from speech energy`() {
        val zeros = ShortArray(160)
        assertTrue(isAllZeroPcm(zeros))
        assertEquals(0f, chunkRms(zeros), 0f)

        val tone = ShortArray(160) { 8000 }
        assertFalse(isAllZeroPcm(tone))
        assertTrue(chunkRms(tone) > 0.2f)
    }
}

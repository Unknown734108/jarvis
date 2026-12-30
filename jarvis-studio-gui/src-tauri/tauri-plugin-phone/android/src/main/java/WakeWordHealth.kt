package com.jarvis.phone

import kotlin.math.sqrt

/**
 * Pure-Kotlin health tracker & diagnostic state for the on-device wake-word engine.
 * Android-free so every failure transition is directly JVM unit-tested.
 *
 * Guarantees the service never silently reports "listening" when:
 *   1. ONNX inference keeps throwing exceptions (`MAX_CONSECUTIVE_INFERENCE_ERRORS`), or
 *   2. AudioRecord delivers only zeros/silence (`ZERO_CHUNKS_DEGRADED_THRESHOLD`).
 */
internal class WakeWordHealth(
    private val maxConsecutiveInferenceErrors: Int = MAX_CONSECUTIVE_INFERENCE_ERRORS,
    private val zeroChunksDegradedThreshold: Int = ZERO_CHUNKS_DEGRADED_THRESHOLD,
) {
    companion object {
        const val STATE_STOPPED = "stopped"
        const val STATE_STARTING = "starting"
        const val STATE_LISTENING = "listening"
        const val STATE_CAPTURING = "capturing"
        const val STATE_DEGRADED = "degraded"
        const val STATE_ERROR = "error"

        /** ~1 s of consecutive 80 ms inference failures aborts instead of staying "listening". */
        const val MAX_CONSECUTIVE_INFERENCE_ERRORS = 12

        /** ~4 s of exact-zero PCM samples indicates muted mic / competing audio app. */
        const val ZERO_CHUNKS_DEGRADED_THRESHOLD = 50
    }

    data class Snapshot(
        val state: String = STATE_STOPPED,
        val model: String = "",
        val audioSource: String = "",
        val error: String = "",
        val chunks: Long = 0L,
        val lastScore: Float = -1f,
        val peakScore: Float = -1f,
        val lastDetectionScore: Float = -1f,
        val lastRms: Float = 0f,
        val consecutiveInferenceErrors: Int = 0,
        val totalInferenceErrors: Int = 0,
        val consecutiveZeroChunks: Int = 0,
        val micMuted: Boolean = false,
    ) {
        val isHealthy: Boolean
            get() = state == STATE_LISTENING || state == STATE_CAPTURING
    }

    @Volatile
    private var state: String = STATE_STOPPED

    @Volatile
    private var model: String = ""

    @Volatile
    private var audioSource: String = ""

    @Volatile
    private var error: String = ""

    @Volatile
    private var chunks: Long = 0L

    @Volatile
    private var lastScore: Float = -1f

    @Volatile
    private var peakScore: Float = -1f

    @Volatile
    private var lastDetectionScore: Float = -1f

    @Volatile
    private var lastRms: Float = 0f

    @Volatile
    private var consecutiveInferenceErrors: Int = 0

    @Volatile
    private var totalInferenceErrors: Int = 0

    @Volatile
    private var consecutiveZeroChunks: Int = 0

    @Synchronized
    fun onStarting(modelAsset: String) {
        state = STATE_STARTING
        model = modelAsset
        audioSource = ""
        error = ""
        chunks = 0L
        lastScore = -1f
        peakScore = -1f
        lastDetectionScore = -1f
        lastRms = 0f
        consecutiveInferenceErrors = 0
        totalInferenceErrors = 0
        consecutiveZeroChunks = 0
    }

    @Synchronized
    fun onAudioStarted(sourceName: String) {
        audioSource = sourceName
        if (state == STATE_STARTING || state == STATE_DEGRADED) {
            state = STATE_LISTENING
            error = ""
        }
        consecutiveZeroChunks = 0
    }

    @Synchronized
    fun onChunk(rms: Float, allZero: Boolean) {
        chunks += 1
        lastRms = rms
        if (allZero || rms <= 0f) {
            consecutiveZeroChunks += 1
            if (consecutiveZeroChunks >= zeroChunksDegradedThreshold && state != STATE_ERROR) {
                state = STATE_DEGRADED
                error = "Microphone is delivering silence — check mic mute, privacy switch, or another app using the mic."
            }
        } else {
            consecutiveZeroChunks = 0
            if (state == STATE_DEGRADED && consecutiveInferenceErrors == 0) {
                state = STATE_LISTENING
                error = ""
            }
        }
    }

    @Synchronized
    fun onInferenceOk(score: Float, capturing: Boolean) {
        consecutiveInferenceErrors = 0
        lastScore = score
        if (score > peakScore) peakScore = score
        if (state != STATE_ERROR && consecutiveZeroChunks < zeroChunksDegradedThreshold) {
            state = if (capturing) STATE_CAPTURING else STATE_LISTENING
            if (error.startsWith("Wake-word inference")) error = ""
        }
    }

    /**
     * Records an inference exception. Returns true when consecutive failures reach the abort
     * threshold so the engine shuts itself down instead of falsely reporting "listening".
     */
    @Synchronized
    fun onInferenceError(message: String): Boolean {
        consecutiveInferenceErrors += 1
        totalInferenceErrors += 1
        val detail = message.ifBlank { "unknown inference error" }
        error = "Wake-word inference failed ($consecutiveInferenceErrors): $detail"
        if (consecutiveInferenceErrors >= maxConsecutiveInferenceErrors) {
            state = STATE_ERROR
            error = "Wake-word engine stopped after $consecutiveInferenceErrors consecutive inference errors: $detail"
            return true
        }
        if (state != STATE_ERROR) state = STATE_DEGRADED
        return false
    }

    @Synchronized
    fun onDetection(score: Float) {
        lastDetectionScore = score
        if (score > peakScore) peakScore = score
        if (state != STATE_ERROR) state = STATE_CAPTURING
    }

    @Synchronized
    fun onCaptureEnded() {
        if (state == STATE_CAPTURING) {
            state = if (consecutiveZeroChunks >= zeroChunksDegradedThreshold) STATE_DEGRADED else STATE_LISTENING
        }
    }

    @Synchronized
    fun onDegraded(message: String) {
        if (state != STATE_ERROR) {
            state = STATE_DEGRADED
            error = message.ifBlank { "Wake-word engine temporarily degraded." }
        }
    }

    @Synchronized
    fun onFatal(message: String) {
        state = STATE_ERROR
        error = message.ifBlank { "Wake-word engine stopped unexpectedly." }
    }

    @Synchronized
    fun onStopped() {
        if (state != STATE_ERROR) {
            state = STATE_STOPPED
            error = ""
        }
    }

    @Synchronized
    fun snapshot(): Snapshot = Snapshot(
        state = state,
        model = model,
        audioSource = audioSource,
        error = error,
        chunks = chunks,
        lastScore = lastScore,
        peakScore = peakScore,
        lastDetectionScore = lastDetectionScore,
        lastRms = lastRms,
        consecutiveInferenceErrors = consecutiveInferenceErrors,
        totalInferenceErrors = totalInferenceErrors,
        consecutiveZeroChunks = consecutiveZeroChunks,
        micMuted = consecutiveZeroChunks >= zeroChunksDegradedThreshold,
    )
}

internal fun chunkRms(chunk: ShortArray): Float {
    if (chunk.isEmpty()) return 0f
    var sum = 0.0
    for (s in chunk) {
        val n = s / 32768.0
        sum += n * n
    }
    return sqrt(sum / chunk.size).toFloat()
}

internal fun isAllZeroPcm(chunk: ShortArray): Boolean {
    if (chunk.isEmpty()) return true
    for (s in chunk) if (s != 0.toShort()) return false
    return true
}

/** AudioSource preference order for wake-word detection on Android / Samsung One UI. */
internal object WakeAudioPolicy {
    const val SOURCE_VOICE_RECOGNITION = "VOICE_RECOGNITION"
    const val SOURCE_MIC = "MIC"

    /** Prefer VOICE_RECOGNITION (speech-tuned, less call DSP), falling back to raw MIC. */
    val preferredSources: List<String> = listOf(SOURCE_VOICE_RECOGNITION, SOURCE_MIC)
}

/** Required ONNX assets for openWakeWord detection. */
internal object WakeAssetPolicy {
    const val MEL_MODEL = "melspectrogram.onnx"
    const val EMBEDDING_MODEL = "embedding_model.onnx"
    const val ASTRA_MODEL = "hey_astra.onnx"
    const val JARVIS_MODEL = "hey_jarvis.onnx"

    fun selectWakeModel(identity: String, available: Set<String>): String? = when {
        identity == WakeWordManager.IDENTITY_JARVIS && JARVIS_MODEL in available -> JARVIS_MODEL
        ASTRA_MODEL in available -> ASTRA_MODEL
        JARVIS_MODEL in available -> JARVIS_MODEL
        else -> null
    }

    fun missingAssets(selectedWakeModel: String?, available: Set<String>): List<String> = buildList {
        if (MEL_MODEL !in available) add(MEL_MODEL)
        if (EMBEDDING_MODEL !in available) add(EMBEDDING_MODEL)
        if (selectedWakeModel == null || selectedWakeModel !in available) {
            add(selectedWakeModel ?: ASTRA_MODEL)
        }
    }
}

// ponytail: the library's WakeWordEngine never exposes the audio it hears, so this file
// drives openWakeWord 0.1.5's `internal` AudioProcessor/OnnxModelRunner itself. The
// suppression works on this build's Kotlin 1.9 (K1); vendor those two classes if a Kotlin 2
// upgrade rejects it.
@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

package com.jarvis.phone

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import com.rementia.openwakeword.lib.audio.AudioProcessor
import com.rementia.openwakeword.lib.ml.OnnxModelRunner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * On-device "Hey Jarvis" — same openWakeWord stack as the desktop Python backend,
 * running locally with no cloud calls until a wake is detected. Same model, audio format,
 * chunking, threshold and cooldown as the library's WakeWordEngine it replaced. Additions:
 * [PreRollRing] and [CommandCapture] — each detection keeps recording until the command
 * ends and hands over one clip, wake and command, without ever giving up the microphone.
 */
class WakeWordManager(
    private val context: Context,
    private val onDetected: (score: Float) -> Unit,
    /** The latest detection's clip: up to 3 s before it plus the command that followed,
     *  until [CommandCapture] heard it end or [stop]. `speech` is false when nothing past
     *  the wake word sounded like speech. */
    private val onClip: (audio: ShortArray, speech: Boolean) -> Unit,
    private val onFatalError: (reason: String) -> Unit = {},
) {
    companion object {
        private const val TAG = "JarvisWW"
        private const val RELEASE_WAIT_MS = 2_000L
        private const val SAMPLE_RATE = 16_000
        /** 80 ms — the step the model scores on (the library's BUFFER_SIZE_IN_SHORTS). */
        private const val CHUNK = 1280
        /** Log one low-noise diagnostic heartbeat every ~10 s (125 × 80 ms chunks). */
        private const val HEARTBEAT_CHUNKS = 125L
        private const val PREFS = "jarvis_wake"
        private const val KEY_SENSITIVITY = "sensitivity"
        private const val KEY_IDENTITY = "identity"
        const val IDENTITY_ASTRA = "astra"
        const val IDENTITY_JARVIS = "jarvis"
        const val IDENTITY_BOTH = "both"

        fun normalizeIdentity(raw: String?): String = when (raw?.trim()?.lowercase()) {
            IDENTITY_JARVIS -> IDENTITY_JARVIS
            IDENTITY_BOTH -> IDENTITY_BOTH
            else -> IDENTITY_ASTRA
        }

        fun getIdentity(context: Context): String =
            normalizeIdentity(
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getString(KEY_IDENTITY, IDENTITY_ASTRA),
            )

        fun setIdentity(context: Context, identity: String?): Boolean {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val normalized = normalizeIdentity(identity)
            if (prefs.getString(KEY_IDENTITY, IDENTITY_ASTRA) == normalized) return true
            return prefs.edit().putString(KEY_IDENTITY, normalized).commit()
        }

        fun setSensitivity(context: Context, level: Int): Boolean {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val normalized = WakeSensitivity.normalize(level)
            if (prefs.getInt(KEY_SENSITIVITY, WakeSensitivity.DEFAULT_LEVEL) == normalized) return true
            return prefs.edit().putInt(KEY_SENSITIVITY, normalized).commit()
        }

        private fun threshold(context: Context): Float = WakeSensitivity.thresholdFor(
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getInt(KEY_SENSITIVITY, WakeSensitivity.DEFAULT_LEVEL),
        )
        private const val COOLDOWN_MS = 3_000L
        /** 3 s of history: "Hey Astra" plus room for a slow speaker. */
        private const val PRE_ROLL_SAMPLES = SAMPLE_RATE * 3

        /** Outlives any one manager: release() cancels [scope] right after stop(). */
        private val reaper = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    /** Recording + inference. Ours, so [stop] can wait for it before closing the models. */
    private var job: Job? = null
    private var processor: AudioProcessor? = null
    private var runner: OnnxModelRunner? = null
    private val ring = PreRollRing(PRE_ROLL_SAMPLES)
    private val noise = NoiseFloor()
    private val health = WakeWordHealth()
    /** The command being recorded after a detection (null = idle-listening). */
    private var capture: CommandCapture? = null

    /** True while a detection's command is still being recorded. */
    val capturing: Boolean
        @Synchronized get() = capture != null

    /** True only when the listen loop is active AND health is listening/capturing (not error/degraded). */
    val isHealthy: Boolean
        get() = job != null && health.snapshot().isHealthy

    internal fun healthSnapshot(): WakeWordHealth.Snapshot = health.snapshot()

    @Synchronized
    private fun beginCapture() {
        capture = CommandCapture(ring.snapshot(), SAMPLE_RATE)
        noise.hold()
    }

    /** Feed the capture; the finished one once its command is over (or [force]d by stop). */
    @Synchronized
    private fun advanceCapture(chunk: ShortArray?, loud: Boolean, force: Boolean): CommandCapture? {
        val c = capture ?: return null
        val done = (chunk != null && c.add(chunk, loud)) || force
        if (!done) return null
        capture = null
        noise.release()
        health.onCaptureEnded()
        android.util.Log.i(
            TAG,
            "command end speech=${c.speech} rms=${"%.4f".format(noise.lastRms)} floor=${"%.4f".format(noise.floor)}",
        )
        return c
    }

    /** Set right before returning false from [start] or aborting after consecutive failures. */
    var lastError: String? = null
        private set

    fun start(): Boolean {
        if (job != null) return true
        lastError = null
        return try {
            require(
                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                    PackageManager.PERMISSION_GRANTED,
            ) { "RECORD_AUDIO permission is required for wake word detection" }
            val assets = context.applicationContext.assets
            val available = assets.list("")?.toSet() ?: emptySet()
            val identity = getIdentity(context)
            val wakeAsset = WakeAssetPolicy.selectWakeModel(identity, available)
            val missing = WakeAssetPolicy.missingAssets(wakeAsset, available)
            check(missing.isEmpty() && wakeAsset != null) {
                "Missing wake-word ONNX assets: ${missing.joinToString(", ")}"
            }
            health.onStarting(wakeAsset)
            android.util.Log.i(TAG, "loading $wakeAsset (identity=$identity, threshold=${"%.2f".format(threshold(context))})")
            val r = OnnxModelRunner(assets, wakeAsset)
            runner = r
            val p = AudioProcessor(assets, r)
            processor = p
            job = scope.launch {
                var lastFire = 0L
                var aborted = false
                // A mic hiccup must not end detection for good: pause briefly and
                // re-open the microphone for as long as we're running.
                while (isActive && !aborted) {
                    try {
                        mic().collect { chunk ->
                            ring.write(chunk)
                            val rms = chunkRms(chunk)
                            health.onChunk(rms, isAllZeroPcm(chunk))
                            val now = System.currentTimeMillis()
                            val loud = noise.loud(chunk)
                            advanceCapture(chunk, loud, force = false)?.let { c ->
                                withContext(Dispatchers.Main) { onClip(c.audio(), c.speech) }
                            }
                            val score = try {
                                p.predictWakeWord(FloatArray(chunk.size) { chunk[it] / 32768f })
                            } catch (e: Exception) {
                                val errMsg = "${e.javaClass.simpleName}: ${e.message ?: "no detail"}"
                                android.util.Log.w(TAG, "inference failed: $errMsg")
                                if (health.onInferenceError(errMsg)) {
                                    aborted = true
                                    val snap = health.snapshot()
                                    lastError = snap.error
                                    android.util.Log.e(TAG, "aborting wake word: ${snap.error}")
                                    withContext(Dispatchers.Main) { onFatalError(snap.error) }
                                    return@collect
                                }
                                return@collect
                            }
                            health.onInferenceOk(score, capturing)
                            val snap = health.snapshot()
                            if (snap.chunks % HEARTBEAT_CHUNKS == 0L) {
                                android.util.Log.i(
                                    TAG,
                                    "heartbeat state=${snap.state} model=${snap.model} src=${snap.audioSource} chunks=${snap.chunks} rms=${"%.4f".format(snap.lastRms)} score=${"%.3f".format(snap.lastScore)} peak=${"%.3f".format(snap.peakScore)} errs=${snap.totalInferenceErrors}",
                                )
                            }
                            if (score > threshold(context) && now - lastFire >= COOLDOWN_MS && !capturing) {
                                lastFire = now
                                android.util.Log.i(TAG, "DETECTION model=${snap.model} src=${snap.audioSource} score=${"%.3f".format(score)} thresh=${"%.2f".format(threshold(context))}")
                                health.onDetection(score)
                                beginCapture()
                                withContext(Dispatchers.Main) { onDetected(score) }
                            }
                        }
                    } catch (e: Exception) {
                        if (!isActive || aborted) break
                        val msg = "microphone hiccup: ${e.javaClass.simpleName}: ${e.message}"
                        android.util.Log.w(TAG, msg)
                        lastError = msg
                        if (e is SecurityException) {
                            aborted = true
                            health.onFatal(msg)
                            withContext(Dispatchers.Main) { onFatalError(msg) }
                            break
                        }
                        health.onDegraded(msg)
                    }
                    if (!aborted) delay(500L)
                }
            }
            android.util.Log.i(TAG, "wake-word loop started (model=$wakeAsset)")
            true
        } catch (e: Exception) {
            val msg = e.message ?: e.javaClass.simpleName
            lastError = msg
            health.onFatal(msg)
            android.util.Log.e(TAG, "start() failed: ${e.javaClass.simpleName}: $msg", e)
            stop()
            false
        }
    }

    /** 16 kHz mono PCM in 80 ms chunks. Prefers VOICE_RECOGNITION for speech/wake accuracy
     *  (especially on Samsung One UI), falling back to raw MIC if unavailable. */
    @SuppressLint("MissingPermission") // checked in start()
    private fun mic(): Flow<ShortArray> = flow {
        val min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val bufBytes = maxOf(min, CHUNK * 2)
        var rec: AudioRecord? = null
        var chosenName = ""
        for (srcName in WakeAudioPolicy.preferredSources) {
            val sourceConst = if (srcName == WakeAudioPolicy.SOURCE_VOICE_RECOGNITION) {
                MediaRecorder.AudioSource.VOICE_RECOGNITION
            } else {
                MediaRecorder.AudioSource.MIC
            }
            val candidate = AudioRecord(
                sourceConst,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufBytes,
            )
            if (candidate.state == AudioRecord.STATE_INITIALIZED) {
                rec = candidate
                chosenName = srcName
                break
            } else {
                candidate.release()
                android.util.Log.w(TAG, "AudioRecord failed to initialize for $srcName; trying fallback")
            }
        }
        val activeRec = rec ?: error("Failed to initialize AudioRecord (VOICE_RECOGNITION and MIC)")
        health.onAudioStarted(chosenName)
        android.util.Log.i(TAG, "AudioRecord initialized source=$chosenName rate=$SAMPLE_RATE chunk=$CHUNK")
        try {
            val buf = ShortArray(CHUNK)
            activeRec.startRecording()
            while (currentCoroutineContext().isActive && health.snapshot().state != WakeWordHealth.STATE_ERROR) {
                val n = activeRec.read(buf, 0, CHUNK)
                if (n > 0) emit(buf.copyOf(n))
            }
        } finally {
            if (activeRec.recordingState == AudioRecord.RECORDSTATE_RECORDING) activeRec.stop()
            activeRec.release()
        }
    }.flowOn(Dispatchers.IO)

    fun stop() {
        // Stopped mid-command (the toggle, a recycle): hand over what was heard rather than
        // lose it with the loop.
        advanceCapture(null, loud = false, force = true)?.let { onClip(it.audio(), it.speech) }
        val j = job
        val p = processor
        val r = runner
        job = null
        processor = null
        runner = null
        health.onStopped()
        // Cancelling only ASKS the loop to stop, and closing the ONNX sessions while an
        // OrtSession.run is still in flight on another thread SIGABRT'd the whole process
        // (2026-09-23), which also left Android marking our accessibility service
        // "crashed". So wait for the loop to actually finish, off the main thread, first.
        reaper.launch {
            val done = j == null || withTimeoutOrNull(RELEASE_WAIT_MS) { j.cancelAndJoin() } != null
            if (!done) {
                // Leaking three small sessions beats crashing the app.
                android.util.Log.w(TAG, "inference didn't stop in ${RELEASE_WAIT_MS}ms; not releasing the models")
                return@launch
            }
            try {
                p?.close()
                r?.close()
            } catch (_: Exception) {
            }
        }
    }

    fun release() {
        stop()
        scope.cancel()
    }
}

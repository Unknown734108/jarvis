package com.jarvis.phone

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.FloatBuffer
import java.security.MessageDigest
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure-JVM 80-dim log-mel filterbank extractor (Kaldi/CAM++ compatible) +
 * optional ONNX Runtime 1.22.0 speaker embedding loader.
 *
 * Notice: No CAM++ `.onnx` weights are bundled in the APK pending VoxCeleb
 * (CC BY-SA 4.0) redistribution approval. `loadVerifiedModel()` only accepts a
 * local file whose SHA-256 matches the caller-supplied pinned digest.
 */
internal object LogMelFbank {
    const val SAMPLE_RATE = 16_000
    const val FRAME_LEN = 400 // 25 ms @ 16 kHz
    const val FRAME_SHIFT = 160 // 10 ms @ 16 kHz
    const val FFT_SIZE = 512
    const val NUM_BINS = 80
    private const val PRE_EMPHASIS = 0.97f
    private const val EPS = 1e-6f

    private fun hzToMel(hz: Float): Float = 1127f * ln(1f + hz / 700f)
    private fun melToHz(mel: Float): Float = 700f * (kotlin.math.exp(mel / 1127f) - 1f)

    private val window: FloatArray by lazy {
        FloatArray(FRAME_LEN) { i ->
            // Povey window: Hann^0.85 (matches Kaldi default for CAM++)
            val hann = 0.5f - 0.5f * cos(2.0 * PI * i / (FRAME_LEN - 1)).toFloat()
            kotlin.math.exp(0.85 * ln(max(hann.toDouble(), 1e-12))).toFloat()
        }
    }

    private val filterbank: Array<FloatArray> by lazy {
        val bins = FFT_SIZE / 2 + 1
        val lowMel = hzToMel(20f)
        val highMel = hzToMel(SAMPLE_RATE / 2f)
        val melPoints = FloatArray(NUM_BINS + 2) { i ->
            lowMel + (highMel - lowMel) * i / (NUM_BINS + 1)
        }
        val fftFreqs = FloatArray(bins) { k -> k.toFloat() * SAMPLE_RATE / FFT_SIZE }
        Array(NUM_BINS) { m ->
            val left = melToHz(melPoints[m])
            val center = melToHz(melPoints[m + 1])
            val right = melToHz(melPoints[m + 2])
            FloatArray(bins) { k ->
                val f = fftFreqs[k]
                when {
                    f >= left && f <= center -> (f - left) / max(center - left, EPS)
                    f > center && f <= right -> (right - f) / max(right - center, EPS)
                    else -> 0f
                }
            }
        }
    }

    /** Extract [numFrames][80] CMVN-normalized log-mel features from PCM16 audio. */
    fun extract(pcm: ShortArray, applyCmvn: Boolean = true): Array<FloatArray> {
        if (pcm.size < FRAME_LEN) return emptyArray()
        val numFrames = 1 + (pcm.size - FRAME_LEN) / FRAME_SHIFT
        val out = Array(numFrames) { FloatArray(NUM_BINS) }
        val re = FloatArray(FFT_SIZE)
        val im = FloatArray(FFT_SIZE)
        val power = FloatArray(FFT_SIZE / 2 + 1)

        for (f in 0 until numFrames) {
            val start = f * FRAME_SHIFT
            re.fill(0f)
            im.fill(0f)
            // DC removal + pre-emphasis + Povey window
            var mean = 0f
            for (i in 0 until FRAME_LEN) mean += pcm[start + i].toFloat()
            mean /= FRAME_LEN
            for (i in 0 until FRAME_LEN) {
                val cur = pcm[start + i].toFloat() - mean
                val prev = if (i == 0) cur else pcm[start + i - 1].toFloat() - mean
                re[i] = (cur - PRE_EMPHASIS * prev) * window[i]
            }
            fftInPlace(re, im)
            for (k in 0..FFT_SIZE / 2) {
                power[k] = re[k] * re[k] + im[k] * im[k]
            }
            for (m in 0 until NUM_BINS) {
                var e = 0f
                val fb = filterbank[m]
                for (k in 0..FFT_SIZE / 2) e += power[k] * fb[k]
                out[f][m] = ln(max(e, EPS))
            }
        }

        if (applyCmvn && numFrames > 0) {
            for (m in 0 until NUM_BINS) {
                var mean = 0.0
                for (f in 0 until numFrames) mean += out[f][m]
                mean /= numFrames
                for (f in 0 until numFrames) out[f][m] = (out[f][m] - mean).toFloat()
            }
        }
        return out
    }

    /** Iterative Cooley-Tukey radix-2 FFT (size must be power of two). */
    private fun fftInPlace(re: FloatArray, im: FloatArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val tr = re[i]; re[i] = re[j]; re[j] = tr
                val ti = im[i]; im[i] = im[j]; im[j] = ti
            }
        }
        var len = 2
        while (len <= n) {
            val ang = -2.0 * PI / len
            val wlenRe = cos(ang).toFloat()
            val wlenIm = sin(ang).toFloat()
            var i = 0
            while (i < n) {
                var wRe = 1f
                var wIm = 0f
                for (k in 0 until len / 2) {
                    val uRe = re[i + k]
                    val uIm = im[i + k]
                    val vRe = re[i + k + len / 2] * wRe - im[i + k + len / 2] * wIm
                    val vIm = re[i + k + len / 2] * wIm + im[i + k + len / 2] * wRe
                    re[i + k] = uRe + vRe
                    im[i + k] = uIm + vIm
                    re[i + k + len / 2] = uRe - vRe
                    im[i + k + len / 2] = uIm - vIm
                    val nextRe = wRe * wlenRe - wIm * wlenIm
                    wIm = wRe * wlenIm + wIm * wlenRe
                    wRe = nextRe
                }
                i += len
            }
            len = len shl 1
        }
    }

    @Suppress("unused")
    fun dbEnergy(pcm: ShortArray): Double {
        if (pcm.isEmpty()) return -120.0
        var sumSq = 0.0
        for (s in pcm) {
            val v = s.toDouble() / 32768.0
            sumSq += v * v
        }
        return 20.0 * log10(max(sqrt(sumSq / pcm.size), 1e-6))
    }
}

internal class SpeakerVerifier : AutoCloseable {
    private var env: OrtEnvironment? = null
    private var session: OrtSession? = null

    val isModelLoaded: Boolean get() = session != null

    /**
     * Load an external user-provided speaker-verification ONNX file ONLY if its
     * SHA-256 matches `expectedSha256Hex`. Refuses tampered or unpinned files.
     */
    fun loadVerifiedModel(modelFile: File, expectedSha256Hex: String): Boolean {
        require(expectedSha256Hex.length == 64) { "Expected 64-char SHA-256 hex digest." }
        if (!modelFile.exists() || !modelFile.isFile) return false
        val actual = sha256Hex(modelFile)
        if (!actual.equals(expectedSha256Hex, ignoreCase = true)) {
            error("Speaker model SHA-256 mismatch — refusing to load unverified model.")
        }
        close()
        val e = OrtEnvironment.getEnvironment()
        val opts = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(2)
        }
        env = e
        session = e.createSession(modelFile.absolutePath, opts)
        return true
    }

    /** Run inference on 16 kHz mono PCM16 audio and return an L2-normalized embedding. */
    fun embed(pcm: ShortArray): FloatArray? {
        val activeEnv = env ?: return null
        val activeSession = session ?: return null
        val quality = VoiceAuthPolicy.checkAudioQuality(pcm)
        if (!quality.acceptable) return null

        val feats = LogMelFbank.extract(pcm, applyCmvn = true)
        if (feats.isEmpty()) return null
        val frames = feats.size
        val bins = LogMelFbank.NUM_BINS
        val flat = FloatBuffer.allocate(frames * bins)
        for (f in 0 until frames) flat.put(feats[f])
        flat.rewind()

        val inputName = activeSession.inputNames.first()
        OnnxTensor.createTensor(activeEnv, flat, longArrayOf(1L, frames.toLong(), bins.toLong())).use { tensor ->
            activeSession.run(mapOf(inputName to tensor)).use { results ->
                val raw = (results[0].value as? Array<FloatArray>)?.firstOrNull() ?: return null
                return VoiceAuthPolicy.averageEmbeddings(listOf(raw))
            }
        }
    }

    private fun sha256Hex(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    override fun close() {
        runCatching { session?.close() }
        session = null
    }
}

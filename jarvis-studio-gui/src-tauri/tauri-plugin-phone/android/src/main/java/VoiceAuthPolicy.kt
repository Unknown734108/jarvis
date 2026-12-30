package com.jarvis.phone

import kotlin.math.abs
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Pure JVM Voice Identity & Owner Authentication policy (Track 3).
 *
 * Kept free of Android framework types so unit tests can verify quality gates,
 * cosine similarity, threshold classification, rate limiting, challenge expiry,
 * FAR/FRR evaluation, and high-risk action invariants directly.
 *
 * Security note: Voice biometrics alone are probabilistic and NOT replay-proof.
 * High-risk actions MUST always require device credential / BiometricPrompt.
 */
internal object VoiceAuthPolicy {
    enum class Role { OWNER, GUEST, UNKNOWN }

    const val SAMPLE_RATE_HZ = 16_000
    const val EMBEDDING_DIM = 512
    const val DEFAULT_OWNER_THRESHOLD = 0.72f
    const val DEFAULT_GUEST_THRESHOLD = 0.65f
    const val MIN_DURATION_MS = 1_200L
    const val MIN_RMS = 0.015f
    const val MAX_CLIP_RATIO = 0.05f

    const val OWNER_GREETING = "Welcome back, boss. What are we doing today?"
    const val UNKNOWN_GREETING = "Sorry. You're not my boss. Access denied."

    private val HIGH_RISK_ACTIONS = setOf(
        "payment",
        "transfer_money",
        "send_money",
        "change_password",
        "delete_account",
        "export_secrets",
        "reset_voice_profile",
        "disable_security",
        "uninstall_app",
        "clear_all_memory",
        "place_international_call",
    )

    data class QualityResult(
        val acceptable: Boolean,
        val durationMs: Long,
        val rms: Float,
        val clipRatio: Float,
        val reason: String,
    )

    data class MatchResult(
        val role: Role,
        val label: String?,
        val score: Float,
        val greeting: String,
    )

    data class EnrolledProfile(
        val id: String,
        val role: Role,
        val label: String,
        val embedding: FloatArray,
    )

    data class FarFrr(
        val far: Double,
        val frr: Double,
        val ownerCount: Int,
        val impostorCount: Int,
    )

    /** True when voice verification alone is NEVER sufficient for this action. */
    fun requiresDeviceAuth(action: String): Boolean =
        action.trim().lowercase() in HIGH_RISK_ACTIONS

    /** Validate 16 kHz mono PCM16 audio before enrollment or verification. */
    fun checkAudioQuality(pcm: ShortArray, sampleRateHz: Int = SAMPLE_RATE_HZ): QualityResult {
        if (sampleRateHz != SAMPLE_RATE_HZ) {
            return QualityResult(false, 0L, 0f, 0f, "Expected ${SAMPLE_RATE_HZ} Hz audio.")
        }
        val durationMs = (pcm.size.toLong() * 1000L) / sampleRateHz
        if (durationMs < MIN_DURATION_MS) {
            return QualityResult(false, durationMs, 0f, 0f, "Sample too short — speak for at least 1.2s.")
        }
        var sumSq = 0.0
        var clipped = 0
        for (s in pcm) {
            val v = s.toFloat() / 32768f
            sumSq += (v * v).toDouble()
            if (abs(s.toInt()) >= 32700) clipped += 1
        }
        val rms = sqrt(sumSq / pcm.size).toFloat()
        val clipRatio = clipped.toFloat() / pcm.size.toFloat()
        if (rms < MIN_RMS) {
            return QualityResult(false, durationMs, rms, clipRatio, "Audio too quiet — move closer to the mic.")
        }
        if (clipRatio > MAX_CLIP_RATIO) {
            return QualityResult(false, durationMs, rms, clipRatio, "Audio clipping detected — lower input volume.")
        }
        return QualityResult(true, durationMs, rms, clipRatio, "ok")
    }

    /** L2-normalized cosine similarity between two equal-length vectors. */
    fun cosineSimilarity(a: FloatArray, b: FloatArray): Float {
        if (a.isEmpty() || a.size != b.size) return 0f
        var dot = 0.0
        var na = 0.0
        var nb = 0.0
        for (i in a.indices) {
            dot += (a[i] * b[i]).toDouble()
            na += (a[i] * a[i]).toDouble()
            nb += (b[i] * b[i]).toDouble()
        }
        val denom = sqrt(na) * sqrt(nb)
        return if (denom > 0.0) (dot / denom).toFloat() else 0f
    }

    /** Average multiple enrollment embeddings and L2-normalize the centroid. */
    fun averageEmbeddings(samples: List<FloatArray>): FloatArray {
        require(samples.isNotEmpty()) { "At least one enrollment sample is required." }
        val dim = samples.first().size
        require(dim > 0) { "Embedding dimension must be positive." }
        val sum = DoubleArray(dim)
        for (s in samples) {
            require(s.size == dim) { "All embeddings must have identical dimension." }
            for (i in 0 until dim) sum[i] += s[i].toDouble()
        }
        var normSq = 0.0
        for (i in 0 until dim) {
            sum[i] /= samples.size.toDouble()
            normSq += sum[i] * sum[i]
        }
        val norm = sqrt(normSq)
        return FloatArray(dim) { i -> if (norm > 0.0) (sum[i] / norm).toFloat() else 0f }
    }

    /** Classify a probe embedding against enrolled owner and guest profiles. */
    fun classify(
        probe: FloatArray,
        profiles: List<EnrolledProfile>,
        ownerThreshold: Float = DEFAULT_OWNER_THRESHOLD,
        guestThreshold: Float = DEFAULT_GUEST_THRESHOLD,
    ): MatchResult {
        var bestOwner: Pair<EnrolledProfile, Float>? = null
        var bestGuest: Pair<EnrolledProfile, Float>? = null
        for (p in profiles) {
            val score = cosineSimilarity(probe, p.embedding)
            when (p.role) {
                Role.OWNER -> if (bestOwner == null || score > bestOwner.second) bestOwner = p to score
                Role.GUEST -> if (bestGuest == null || score > bestGuest.second) bestGuest = p to score
                Role.UNKNOWN -> Unit
            }
        }
        if (bestOwner != null && bestOwner.second >= ownerThreshold) {
            return MatchResult(Role.OWNER, bestOwner.first.label, bestOwner.second, OWNER_GREETING)
        }
        if (bestGuest != null && bestGuest.second >= guestThreshold) {
            val g = bestGuest.first.label
            return MatchResult(Role.GUEST, g, bestGuest.second, "Hello $g. Guest access is active.")
        }
        val bestScore = maxOf(bestOwner?.second ?: 0f, bestGuest?.second ?: 0f)
        return MatchResult(Role.UNKNOWN, null, bestScore, UNKNOWN_GREETING)
    }

    /** Evaluate False Acceptance Rate and False Rejection Rate. */
    fun evaluateFarFrr(
        ownerScores: List<Float>,
        impostorScores: List<Float>,
        threshold: Float,
    ): FarFrr {
        val frr = if (ownerScores.isEmpty()) 0.0 else ownerScores.count { it < threshold }.toDouble() / ownerScores.size
        val far = if (impostorScores.isEmpty()) 0.0 else impostorScores.count { it >= threshold }.toDouble() / impostorScores.size
        return FarFrr(far = far, frr = frr, ownerCount = ownerScores.size, impostorCount = impostorScores.size)
    }

    /** Anti-replay challenge expiration check. */
    fun isChallengeValid(expectedNonce: String, providedNonce: String, expiresAtMs: Long, nowMs: Long): Boolean =
        expectedNonce.isNotBlank() && expectedNonce == providedNonce && nowMs <= expiresAtMs

    /** Stateful exponential lockout after repeated failed speaker checks. */
    class RateLimiter {
        var failures: Int = 0
            private set
        var lockedUntilMs: Long = 0L
            private set

        fun isAllowed(nowMs: Long): Boolean = nowMs >= lockedUntilMs

        fun waitMs(nowMs: Long): Long = if (nowMs < lockedUntilMs) lockedUntilMs - nowMs else 0L

        fun recordFailure(nowMs: Long): Long {
            failures += 1
            if (failures >= 3) {
                val power = min(failures - 3, 5)
                val wait = min((15_000.0 * 2.0.pow(power)).toLong(), 5 * 60_000L)
                lockedUntilMs = nowMs + wait
                return wait
            }
            return 0L
        }

        fun recordSuccess() {
            failures = 0
            lockedUntilMs = 0L
        }
    }
}

package com.jarvis.phone

/**
 * Pluggable speaker-verification model provider interface (Phase 5 Gap 3).
 *
 * Licensing status (verified Dec 2026):
 *   - CAM++ / SpeechBrain ECAPA / WeSpeaker ResNet34-LM: trained on VoxCeleb
 *     (YouTube-scraped interviews without individual biometric consents).
 *   - ECAPA2: CC-BY-NC-4.0 (non-commercial).
 *   - NVIDIA TitaNet-Large: proprietary NeMo terms.
 *   - Picovoice Eagle: free tier is evaluation-only; commercial Foundation plan is $6,000/yr.
 *
 * Therefore `UnbundledSpeakerModelProvider` remains active by default until a
 * commercially cleared model license or consented-dataset checkpoint is approved.
 * Voice identity NEVER authorizes high-risk/financial/destructive actions alone.
 */
internal interface SpeakerModelProvider {
    val providerId: String
    val licenseVerified: Boolean
    val isReady: Boolean
    val unavailableReason: String

    /** Compute speaker embedding vector from 16 kHz mono PCM, or null when unbundled. */
    fun embed(pcm16k: FloatArray): FloatArray?
}

internal object UnbundledSpeakerModelProvider : SpeakerModelProvider {
    override val providerId: String = "unbundled_model_not_bundled"
    override val licenseVerified: Boolean = false
    override val isReady: Boolean = false
    override val unavailableReason: String =
        "BLOCKED by model/dataset licensing (no free commercially cleared non-VoxCeleb speaker checkpoint verified). Using BiometricPrompt / PIN fallback."

    override fun embed(pcm16k: FloatArray): FloatArray? = null
}

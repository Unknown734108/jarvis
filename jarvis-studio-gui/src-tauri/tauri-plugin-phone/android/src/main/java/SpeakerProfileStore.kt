package com.jarvis.phone

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts speaker identity embeddings (NEVER raw audio) using a dedicated
 * non-exportable Android Keystore AES-256-GCM key. Mirrors `SecureSecretStore`.
 */
internal class SpeakerProfileStore(
    private val context: Context,
    private val keyAlias: String = DEFAULT_KEY_ALIAS,
    private val preferencesName: String = DEFAULT_PREFS,
) {
    companion object {
        private const val KEYSTORE = "AndroidKeyStore"
        internal const val DEFAULT_KEY_ALIAS = "astra.voice.identity.v1"
        internal const val DEFAULT_PREFS = "astra_voice_profiles_v1"
        private const val VERSION = "v1"
        private const val GCM_TAG_BITS = 128
        private const val MAX_PROFILES = 11 // 1 owner + up to 10 guests
    }

    private val lock = Any()
    private val prefs by lazy {
        context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)
    }

    private fun key(): SecretKey = synchronized(lock) {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (store.getKey(keyAlias, null) as? SecretKey)?.let { return@synchronized it }

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                keyAlias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(false)
                .setRandomizedEncryptionRequired(true)
                .build(),
        )
        generator.generateKey()
    }

    private fun aad(profileId: String): ByteArray =
        "astra-voice-profile-v1\n$profileId".toByteArray(StandardCharsets.UTF_8)

    private fun encodeEmbedding(vec: FloatArray): String {
        val buf = ByteBuffer.allocate(vec.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        for (v in vec) buf.putFloat(v)
        return Base64.encodeToString(buf.array(), Base64.NO_WRAP)
    }

    private fun decodeEmbedding(b64: String): FloatArray {
        val raw = Base64.decode(b64, Base64.NO_WRAP)
        require(raw.size % 4 == 0) { "corrupted speaker embedding" }
        val buf = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)
        return FloatArray(raw.size / 4) { buf.getFloat() }
    }

    fun saveProfile(profile: VoiceAuthPolicy.EnrolledProfile) = synchronized(lock) {
        require(profile.id.isNotBlank()) { "profile id is empty" }
        require(profile.embedding.isNotEmpty()) { "embedding is empty" }
        val existingIds = prefs.all.keys
        if (profile.id !in existingIds && existingIds.size >= MAX_PROFILES) {
            error("Maximum enrolled voice profiles ($MAX_PROFILES) reached.")
        }
        val payload = JSONObject()
            .put("id", profile.id)
            .put("role", profile.role.name)
            .put("label", profile.label)
            .put("embedding", encodeEmbedding(profile.embedding))
            .put("updatedAt", System.currentTimeMillis())
            .toString()
            .toByteArray(StandardCharsets.UTF_8)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key())
            cipher.updateAAD(aad(profile.id))
            val ct = cipher.doFinal(payload)
            val encoded = "$VERSION.${Base64.encodeToString(cipher.iv, Base64.NO_WRAP)}.${Base64.encodeToString(ct, Base64.NO_WRAP)}"
            check(prefs.edit().putString(profile.id, encoded).commit()) {
                "could not persist encrypted speaker profile"
            }
        } finally {
            payload.fill(0)
        }
    }

    fun loadAll(): List<VoiceAuthPolicy.EnrolledProfile> = synchronized(lock) {
        val out = mutableListOf<VoiceAuthPolicy.EnrolledProfile>()
        for ((id, raw) in prefs.all) {
            val encoded = raw as? String ?: continue
            runCatching {
                val parts = encoded.split('.', limit = 3)
                require(parts.size == 3 && parts[0] == VERSION)
                val iv = Base64.decode(parts[1], Base64.NO_WRAP)
                val ct = Base64.decode(parts[2], Base64.NO_WRAP)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(GCM_TAG_BITS, iv))
                cipher.updateAAD(aad(id))
                val pt = cipher.doFinal(ct)
                try {
                    val obj = JSONObject(String(pt, StandardCharsets.UTF_8))
                    VoiceAuthPolicy.EnrolledProfile(
                        id = obj.getString("id"),
                        role = VoiceAuthPolicy.Role.valueOf(obj.getString("role")),
                        label = obj.getString("label"),
                        embedding = decodeEmbedding(obj.getString("embedding")),
                    )
                } finally {
                    pt.fill(0)
                }
            }.getOrNull()?.let(out::add)
        }
        out
    }

    fun summaryJson(): JSONArray = JSONArray().apply {
        for (p in loadAll()) {
            put(
                JSONObject()
                    .put("id", p.id)
                    .put("role", p.role.name.lowercase())
                    .put("label", p.label)
                    .put("dim", p.embedding.size),
            )
        }
    }

    fun deleteProfile(id: String) = synchronized(lock) {
        check(prefs.edit().remove(id).commit()) { "could not delete speaker profile" }
    }

    fun resetAll() = synchronized(lock) {
        check(prefs.edit().clear().commit()) { "could not reset speaker profiles" }
    }
}

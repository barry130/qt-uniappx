package uts.sdk.modules.qtJsEngine

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Only signed first-party files use this bridge. The scripting engine has no vault binding. */
object QtPluginVault {
    private const val ALIAS = "qt.official.plugin.v1"
    private const val TTL = 600_000L
    private val aad = "QuietMusic/qtplugin/A256GCM/v1".toByteArray()
    private val prefix = hex("3059301306072a8648ce3d020106082a8648ce3d030107034200")
    private val exchanges = LinkedHashMap<String, Pair<Long, PrivateKey>>()
    private val pending = LinkedHashMap<String, Pair<Long, ByteArray>>()

    private fun hex(value: String) = ByteArray(value.length / 2) { i ->
        value.substring(i * 2, i * 2 + 2).toInt(16).toByte()
    }

    private fun deviceKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val modes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        generator.init(KeyGenParameterSpec.Builder(ALIAS, modes)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build())
        return generator.generateKey()
    }

    private fun decrypt(key: SecretKey, bytes: ByteArray, context: ByteArray): ByteArray {
        require(bytes.size > 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(context)
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    private fun begin(now: Long): String {
        val generator = KeyPairGenerator.getInstance("EC")
        generator.initialize(ECGenParameterSpec("secp256r1"))
        val pair = generator.generateKeyPair()
        val spki = pair.public.encoded
        require(spki.size == prefix.size + 65 && spki[prefix.size].toInt() == 4)
        val point = Base64.encodeToString(spki.copyOfRange(prefix.size, spki.size), Base64.NO_WRAP)
        exchanges[point] = now to pair.private
        return point
    }

    private fun hmac(key: ByteArray, bytes: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(bytes)
    }

    private fun unwrap(hash: String, context: ByteArray, answer: String): ByteArray {
        val parts = answer.split('.')
        require(parts.size == 3)
        val privateKey = requireNotNull(exchanges.remove(parts[0])).second
        val point = Base64.decode(parts[1], Base64.NO_WRAP)
        val encrypted = Base64.decode(parts[2], Base64.NO_WRAP)
        require(point.size == 65 && point[0].toInt() == 4 && encrypted.size == 60)
        val peer = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(prefix + point))
        val agreement = KeyAgreement.getInstance("ECDH")
        agreement.init(privateKey)
        agreement.doPhase(peer, true)
        val shared = agreement.generateSecret()
        val prk = hmac(hex(hash), shared)
        val wrapping = hmac(prk, context + byteArrayOf(1))
        try {
            return decrypt(SecretKeySpec(wrapping, "AES"), encrypted, context)
        } finally {
            shared.fill(0)
            prk.fill(0)
            wrapping.fill(0)
        }
    }

    private fun open(payload: String, fileKey: ByteArray): String {
        require(payload.startsWith("QTENC1.") && payload.length <= 4194304 && fileKey.size == 32)
        val sealed = Base64.decode(payload.substring(7), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val clear = decrypt(SecretKeySpec(fileKey, "AES"), sealed, aad)
        return try { String(clear, Charsets.UTF_8) } finally { clear.fill(0) }
    }

    // The UTS wrapper runs on a worker. Serialize keystore creation and preview lifetime changes.
    @JvmStatic
    @Synchronized
    fun perform(app: Context, action: String, hash: String, info: String, value: String, file: String): String {
        require(hash.matches(Regex("[0-9a-f]{64}")))
        val now = android.os.SystemClock.elapsedRealtime()
        while (exchanges.isNotEmpty() && ((action == "begin" && exchanges.size >= 16) || now - exchanges.values.first().first >= TTL)) {
            exchanges.remove(exchanges.keys.first())
        }
        while (pending.isNotEmpty() && (now - pending.values.first().first >= TTL)) {
            pending.remove(pending.keys.first())?.second?.fill(0)
        }
        val prefs = app.getSharedPreferences(ALIAS, Context.MODE_PRIVATE)
        val address = hash.toByteArray()
        return when (action) {
            "begin" -> begin(now)
            "open" -> {
                val key = unwrap(hash, info.toByteArray(), value)
                try {
                    val clear = open(file, key)
                    pending.remove(hash)?.second?.fill(0)
                    if (pending.size >= 16) pending.remove(pending.keys.first())?.second?.fill(0)
                    pending[hash] = now to key.copyOf()
                    clear
                } finally { key.fill(0) }
            }
            "preview" -> open(file, requireNotNull(pending[hash]).second)
            "save" -> {
                val key = requireNotNull(pending.remove(hash)).second
                try {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, deviceKey())
                    cipher.updateAAD(address)
                    val data = Base64.encodeToString(cipher.iv + cipher.doFinal(key), Base64.NO_WRAP)
                    check(prefs.edit().putString(hash, data).commit())
                    "ok"
                } finally { key.fill(0) }
            }
            "restore" -> {
                val encoded = prefs.getString(hash, null) ?: return ""
                val key = decrypt(deviceKey(), Base64.decode(encoded, Base64.NO_WRAP), address)
                try { open(file, key) } finally { key.fill(0) }
            }
            "remove" -> {
                pending.remove(hash)?.second?.fill(0)
                check(prefs.edit().remove(hash).commit())
                "ok"
            }
            else -> error("unknown operation")
        }
    }
}

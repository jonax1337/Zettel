package digital.laux.zettel.mobile

import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class SetArgs {
    lateinit var key: String
    lateinit var value: String
}

@InvokeArg
class GetArgs {
    lateinit var key: String
}

/** Values encrypted with an AES key that lives in the Android Keystore; only ciphertext reaches the app's files. */
@TauriPlugin
class SecureStorePlugin(private val activity: Activity) : Plugin(activity) {
    private val alias = "zettel-secure-store"
    private val prefs = activity.getSharedPreferences("zettel-secure-store", Context.MODE_PRIVATE)

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun key(): SecretKey {
        (keyStore().getKey(alias, null) as SecretKey?)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    @Command
    fun set(invoke: Invoke) {
        val args = invoke.parseArgs(SetArgs::class.java)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val sealed = cipher.doFinal(args.value.toByteArray(Charsets.UTF_8))
        prefs.edit().putString(args.key, b64(cipher.iv) + ":" + b64(sealed)).apply()
        invoke.resolve()
    }

    @Command
    fun get(invoke: Invoke) {
        val args = invoke.parseArgs(GetArgs::class.java)
        val ret = JSObject()
        val stored = prefs.getString(args.key, null)
        if (stored == null) {
            ret.put("value", null)
        } else {
            val (iv, sealed) = stored.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            ret.put("value", String(cipher.doFinal(sealed), Charsets.UTF_8))
        }
        invoke.resolve(ret)
    }

    @Command
    fun info(invoke: Invoke) {
        val key = key()
        val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore").getKeySpec(key, KeyInfo::class.java) as KeyInfo
        val ret = JSObject()
        ret.put("alias", alias)
        ret.put("inKeystore", keyStore().containsAlias(alias))
        ret.put("securityLevel", if (android.os.Build.VERSION.SDK_INT >= 31) info.securityLevel else -1)
        ret.put("storedKeys", JSObject().apply { prefs.all.keys.forEach { put(it, true) } })
        invoke.resolve(ret)
    }
}

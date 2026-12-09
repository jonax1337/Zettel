package digital.laux.zettel.device

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.Logger
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class KeyArgs {
    lateinit var key: String
}

@InvokeArg
class KeyValueArgs {
    lateinit var key: String
    lateinit var value: String
}

@InvokeArg
class UriArgs {
    lateinit var uri: String
}

private const val KEY_ALIAS = "zettel-secrets"
private const val PREFERENCES = "zettel-secrets"
private const val TRANSFORMATION = "AES/GCM/NoPadding"
private const val TAG_BITS = 128

/**
 * Secrets encrypted with an AES key that never leaves the Android Keystore; the app's files hold only
 * IV and ciphertext. Also hands links to the phone's own apps. Called by the app's Rust code, not by
 * the webview.
 */
@TauriPlugin
class DevicePlugin(private val activity: Activity) : Plugin(activity) {
    private val preferences = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun secretKey(): SecretKey {
        (keyStore().getKey(KEY_ALIAS, null) as SecretKey?)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(text: String) = Base64.decode(text, Base64.NO_WRAP)

    @Command
    fun setSecret(invoke: Invoke) {
        val args = invoke.parseArgs(KeyValueArgs::class.java)
        try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey())
            val sealed = cipher.doFinal(args.value.toByteArray(Charsets.UTF_8))
            if (!preferences.edit().putString(args.key, encode(cipher.iv) + ":" + encode(sealed)).commit()) {
                invoke.reject("Der Schlüsselspeicher konnte nicht geschrieben werden.")
                return
            }
            invoke.resolve()
        } catch (e: GeneralSecurityException) {
            invoke.reject("Der Schlüsselspeicher hat das Speichern abgelehnt: ${e.message}")
        }
    }

    @Command
    fun getSecret(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        val result = JSObject()
        result.put("value", read(args.key))
        invoke.resolve(result)
    }

    @Command
    fun deleteSecret(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        preferences.edit().remove(args.key).commit()
        invoke.resolve()
    }

    @Command
    fun openUri(invoke: Invoke) {
        val args = invoke.parseArgs(UriArgs::class.java)
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(args.uri)))
            invoke.resolve()
        } catch (e: ActivityNotFoundException) {
            invoke.reject("Auf diesem Telefon ist keine App dafür eingerichtet.")
        }
    }

    /**
     * The webview's file chooser has the camera write into the app's own Pictures folder (wry's
     * RustWebChromeClient) and leaves the file there; the app keeps receipts in its own data folder.
     */
    @Command
    fun discardCameraPhotos(invoke: Invoke) {
        activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.listFiles()?.forEach { it.delete() }
        invoke.resolve()
    }

    /** A value the key can no longer open (the Keystore key was lost, say after a restore) counts as missing. */
    private fun read(key: String): String? {
        val stored = preferences.getString(key, null) ?: return null
        return try {
            val (iv, sealed) = stored.split(":").map(::decode)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(sealed), Charsets.UTF_8)
        } catch (e: Exception) {
            Logger.error("Gespeichertes Geheimnis nicht lesbar, wird verworfen: ${e.message}")
            preferences.edit().remove(key).commit()
            null
        }
    }
}

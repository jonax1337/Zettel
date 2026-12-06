package digital.laux.zettel.mobile

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

/** Photos as files in the app's cache: taken with the system camera or copied from the system picker. */
@TauriPlugin
class CapturePlugin(private val activity: Activity) : Plugin(activity) {
    private var pending: File? = null

    private fun newFile(ext: String): File {
        val dir = File(activity.cacheDir, "captures").apply { mkdirs() }
        return File(dir, "capture-${System.currentTimeMillis()}.$ext")
    }

    private fun resolved(invoke: Invoke, file: File) {
        val ret = JSObject()
        ret.put("path", file.absolutePath)
        ret.put("size", file.length())
        invoke.resolve(ret)
    }

    @Command
    fun capture(invoke: Invoke) {
        val file = newFile("jpg")
        pending = file
        val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivityForResult(invoke, intent, "captured")
    }

    @ActivityCallback
    fun captured(invoke: Invoke, result: ActivityResult) {
        val file = pending
        pending = null
        if (result.resultCode != Activity.RESULT_OK || file == null || file.length() == 0L) {
            file?.delete()
            invoke.reject("Kein Foto aufgenommen")
            return
        }
        resolved(invoke, file)
    }

    @Command
    fun pick(invoke: Invoke) {
        val intent = if (Build.VERSION.SDK_INT >= 33) {
            Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
        } else {
            Intent(Intent.ACTION_GET_CONTENT).setType("image/*").addCategory(Intent.CATEGORY_OPENABLE)
        }
        startActivityForResult(invoke, intent, "picked")
    }

    @ActivityCallback
    fun picked(invoke: Invoke, result: ActivityResult) {
        val uri: Uri? = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.reject("Kein Bild gewählt")
            return
        }
        val file = newFile("img")
        activity.contentResolver.openInputStream(uri).use { input ->
            if (input == null) { invoke.reject("Bild nicht lesbar"); return }
            file.outputStream().use { input.copyTo(it) }
        }
        resolved(invoke, file)
    }
}

@file:JvmName("FilePickerPlugin")

package user.n14p5g.filepicker

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Base64
import app.valenced.plugins.PluginScope
import app.valenced.plugins.plugin
import app.valenced.xposed.api.registerNativeAsyncMethod
import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred

private val filePickerController = FilePickerController()
private const val PICKER_REQUEST_CODE = 0xF17C

val filePickerPlugin = plugin {
    start { filePickerController.start(this) }
    stop { filePickerController.stop() }
}

private class FilePickerController {
    private var activity: Activity? = null
    private var pendingRequest: CompletableDeferred<Uri>? = null
    private var activityResultHook: XC_MethodHook.Unhook? = null

    fun start(scope: PluginScope) {
        scope.withAppActivity { hostActivity ->
            activity = hostActivity
            registerActivityResultHook()
        }

        scope.registerNativeAsyncMethod("file-picker.pickFile") { args ->
            val mimeTypes = (args.firstOrNull() as? List<*>)
                ?.filterIsInstance<String>()
                .orEmpty()
            pickFile(mimeTypes)
        }
        scope.registerNativeAsyncMethod("file-picker.pickFolder") {
            pickFolder()
        }
        scope.registerNativeAsyncMethod("file-picker.saveFile") { args ->
            val fileName = args.getOrNull(0) as? String
                ?: throw IllegalArgumentException("Missing file name")
            val mimeType = args.getOrNull(1) as? String
                ?: throw IllegalArgumentException("Missing MIME type")
            val contents = args.getOrNull(2) as? String
                ?: throw IllegalArgumentException("Missing file contents")
            saveFile(fileName, mimeType, contents)
        }
        scope.registerNativeAsyncMethod("file-picker.readFile") { args ->
            val source = args.firstOrNull() as? String
                ?: throw IllegalArgumentException("Missing file source")
            readFile(source)
        }
        scope.registerNativeAsyncMethod("file-picker.readText") { args ->
            val source = args.firstOrNull() as? String
                ?: throw IllegalArgumentException("Missing file source")
            readText(source)
        }
    }

    fun stop() {
        pendingRequest?.cancel()
        pendingRequest = null
        activityResultHook?.unhook()
        activityResultHook = null
        activity = null
    }

    private fun registerActivityResultHook() {
        if (activityResultHook != null) return

        val onActivityResult = Activity::class.java.getDeclaredMethod(
            "onActivityResult",
            Int::class.javaPrimitiveType,
            Int::class.javaPrimitiveType,
            Intent::class.java,
        )
        activityResultHook = XposedBridge.hookMethod(
            onActivityResult,
            object : XC_MethodHook() {
                override fun afterHookedMethod(param: MethodHookParam) {
                    if (param.args[0] != PICKER_REQUEST_CODE) return
                    handleResult(
                        resultCode = param.args[1] as Int,
                        data = param.args[2] as? Intent,
                    )
                }
            },
        )
    }

    private suspend fun pickFile(mimeTypes: List<String>): String =
        launchPicker {
            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = if (mimeTypes.size == 1) mimeTypes[0] else "*/*"
                if (mimeTypes.size > 1) {
                    putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
                }
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
            }
        }

    private suspend fun pickFolder(): String =
        launchPicker {
            Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        }

    private suspend fun saveFile(fileName: String, mimeType: String, contents: String): String {
        val uri = Uri.parse(launchPicker {
            Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = mimeType
                putExtra(Intent.EXTRA_TITLE, fileName)
            }
        })
        val currentActivity = activity
            ?: throw IllegalStateException("File picker activity is not available")
        currentActivity.contentResolver.openOutputStream(uri, "wt")?.use {
            it.write(contents.toByteArray(Charsets.UTF_8))
        } ?: throw IllegalStateException("Unable to create file at $uri")
        return uri.toString()
    }

    private suspend fun launchPicker(
        intent: () -> Intent,
    ): String {
        val result = CompletableDeferred<Uri>()
        val currentActivity = activity
            ?: throw IllegalStateException("File picker activity is not available")
        currentActivity.runOnUiThread {
            pendingRequest?.cancel(CancellationException("Superseded by another picker request"))
            pendingRequest = result
            try {
                currentActivity.startActivityForResult(intent(), PICKER_REQUEST_CODE)
            } catch (e: Exception) {
                pendingRequest = null
                result.completeExceptionally(e)
            }
        }
        return result.await().toString()
    }

    private fun readFile(source: String): String {
        return Base64.encodeToString(readBytes(source), Base64.NO_WRAP)
    }

    private fun readText(source: String): String {
        return readBytes(source).toString(Charsets.UTF_8)
    }

    private fun readBytes(source: String): ByteArray {
        val uri = Uri.parse(source)
        return if (uri.scheme == "content" || uri.scheme == "file") {
            val currentActivity = activity
                ?: throw IllegalStateException("File picker activity is not available")
            currentActivity.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                ?: throw IllegalStateException("Unable to open $source")
        } else {
            java.io.File(source).inputStream().use { it.readBytes() }
        }
    }

    private fun handleResult(resultCode: Int, data: Intent?) {
        val request = pendingRequest ?: return
        pendingRequest = null

        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || data == null || uri == null) {
            request.completeExceptionally(CancellationException("Picker was cancelled"))
            return
        }

        val permissionFlags = (data.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) or
            (data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        if (permissionFlags != 0) {
            // Persistent permission is optional (callers copy the file right away);
            // it throws SecurityException when the grant is not persistable.
            runCatching {
                activity?.contentResolver?.takePersistableUriPermission(uri, permissionFlags)
            }
        }
        request.complete(uri)
    }
}

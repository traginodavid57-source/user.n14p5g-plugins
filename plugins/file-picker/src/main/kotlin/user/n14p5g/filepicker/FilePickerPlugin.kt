@file:JvmName("FilePickerPlugin")

package user.n14p5g.filepicker

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import app.valenced.plugins.PluginScope
import app.valenced.plugins.plugin
import app.valenced.xposed.api.registerNativeAsyncMethod
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred

private val filePickerController = FilePickerController()

val filePickerPlugin = plugin {
    start { filePickerController.start(this) }
    stop { filePickerController.stop() }
}

private class FilePickerController {
    private var activity: ComponentActivity? = null
    private var pendingRequest: CompletableDeferred<Uri>? = null
    private var filePickerLauncher: ActivityResultLauncher<Intent>? = null
    private var folderPickerLauncher: ActivityResultLauncher<Intent>? = null

    fun start(scope: PluginScope) {
        scope.withAppActivity { hostActivity ->
            val componentActivity = hostActivity as? ComponentActivity
            if (componentActivity == null) {
                scope.log.w(
                    "File picker requires a ComponentActivity; got ${hostActivity.javaClass.name}",
                )
                return@withAppActivity
            }
            registerLaunchers(componentActivity)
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
    }

    fun stop() {
        pendingRequest?.cancel()
        pendingRequest = null
        filePickerLauncher?.unregister()
        folderPickerLauncher?.unregister()
        filePickerLauncher = null
        folderPickerLauncher = null
        activity = null
    }

    private fun registerLaunchers(componentActivity: ComponentActivity) {
        if (activity === componentActivity) return

        filePickerLauncher?.unregister()
        folderPickerLauncher?.unregister()
        activity = componentActivity
        filePickerLauncher = componentActivity.activityResultRegistry.register(
            "file-picker.pickFile",
            ActivityResultContracts.StartActivityForResult(),
            ::handleResult,
        )
        folderPickerLauncher = componentActivity.activityResultRegistry.register(
            "file-picker.pickFolder",
            ActivityResultContracts.StartActivityForResult(),
            ::handleResult,
        )
    }

    private suspend fun pickFile(mimeTypes: List<String>): String =
        launchPicker(filePickerLauncher) {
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
        launchPicker(folderPickerLauncher) {
            Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        }

    private suspend fun launchPicker(
        launcher: ActivityResultLauncher<Intent>?,
        intent: () -> Intent,
    ): String {
        val result = CompletableDeferred<Uri>()
        val currentActivity = activity
            ?: throw IllegalStateException("File picker activity is not available")
        val currentLauncher = launcher
            ?: throw IllegalStateException("File picker activity is not available")
        currentActivity.runOnUiThread {
            pendingRequest?.cancel(CancellationException("Superseded by another picker request"))
            pendingRequest = result
            try {
                currentLauncher.launch(intent())
            } catch (e: Exception) {
                pendingRequest = null
                result.completeExceptionally(e)
            }
        }
        return result.await().toString()
    }

    private fun handleResult(result: ActivityResult) {
        val request = pendingRequest ?: return
        pendingRequest = null

        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || data == null || uri == null) {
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

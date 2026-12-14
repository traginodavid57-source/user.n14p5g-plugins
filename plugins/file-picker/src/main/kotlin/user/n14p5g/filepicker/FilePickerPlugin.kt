@file:JvmName("FilePickerPlugin")

package user.n14p5g.filepicker

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import app.valenced.plugins.PluginContext
import app.valenced.plugins.plugin
import app.valenced.xposed.api.registerMethod
import app.valenced.xposed.api.unregisterMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import kotlinx.coroutines.launch

val filePickerPlugin = plugin {
    private var activity: Activity? = null
    private var pendingRequest: Channel<Result<Uri>>? = null
    private val scope = CoroutineScope(Dispatchers.Main)
    private val job = Job()
    private var filePickerLauncher: ActivityResultLauncher<Intent>? = null
    private var folderPickerLauncher: ActivityResultLauncher<Intent>? = null

    override fun start(ctx: PluginContext) {
        activity = ctx.androidContext as? Activity
        initLaunchers()
        registerMethods()
    }

    override fun stop() {
        job.cancel()
        unregisterMethod("file-picker.pickFile")
        unregisterMethod("file-picker.pickFolder")
    }

    private fun initLaunchers() {
        activity?.let { act ->
            filePickerLauncher = act.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result: ActivityResult ->
                handleResult(result)
            }
            folderPickerLauncher = act.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result: ActivityResult ->
                handleResult(result)
            }
        }
    }

    private fun registerMethods() {
        registerMethod("file-picker.pickFile") { mimeTypes: List<String> ->
            pickFile(mimeTypes)
        }
        registerMethod("file-picker.pickFolder") {
            pickFolder()
        }
    }

    private fun pickFile(mimeTypes: List<String>): ReceiveChannel<Result<Uri>> {
        val channel = Channel<Result<Uri>>(1)
        pendingRequest = channel

        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (mimeTypes.size == 1) mimeTypes[0] else "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
        }

        filePickerLauncher?.launch(intent) ?: channel.send(Result.failure(Exception("No activity")))

        return channel
    }

    private fun pickFolder(): ReceiveChannel<Result<Uri>> {
        val channel = Channel<Result<Uri>>(1)
        pendingRequest = channel

        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.ROOT_URI)
        }

        folderPickerLauncher?.launch(intent) ?: channel.send(Result.failure(Exception("No activity")))

        return channel
    }

    private fun handleResult(result: ActivityResult) {
        val channel = pendingRequest ?: return
        pendingRequest = null

        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            val uri = result.data?.data
            uri?.let {
                // Persist permission
                activity?.contentResolver?.takePersistableUriPermission(
                    it,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
                channel.send(Result.success(it))
            } ?: channel.send(Result.failure(Exception("No URI returned")))
        } else {
            channel.send(Result.failure(Exception("User cancelled")))
        }
        channel.close()
    }
}

sealed class Result<out T> {
    data class Success<out T>(val value: T) : Result<T>()
    data class Failure(val error: Exception) : Result<Nothing>()

    companion object {
        fun <T> success(value: T): Result<T> = Success(value)
        fun <T> failure(error: Exception): Result<T> = Failure(error)
    }
}
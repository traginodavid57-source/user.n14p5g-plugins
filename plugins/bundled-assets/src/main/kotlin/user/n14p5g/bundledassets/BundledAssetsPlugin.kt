@file:JvmName("BundledAssetsPlugin")

package user.n14p5g.bundledassets

import android.util.Base64
import app.valenced.plugins.plugin
import app.valenced.xposed.api.registerNativeAsyncMethod
import java.io.File

val bundledAssetsPlugin = plugin {
    start {
        val assetsDirectory = File(pluginDir, "assets").canonicalFile
        registerNativeAsyncMethod("${manifest.id}.readBundledAsset") { args ->
            val asset = resolveBundledAsset(assetsDirectory, args.firstOrNull() as? String)
            Base64.encodeToString(asset.readBytes(), Base64.NO_WRAP)
        }
        registerNativeAsyncMethod("${manifest.id}.readBundledText") { args ->
            val asset = resolveBundledAsset(assetsDirectory, args.firstOrNull() as? String)
            asset.readText(Charsets.UTF_8)
        }
    }
}

private fun resolveBundledAsset(assetsDirectory: File, relativePath: String?): File {
    val path = relativePath ?: throw IllegalArgumentException("Missing bundled asset path")
    val asset = File(assetsDirectory, path).canonicalFile
    if (!asset.path.startsWith(assetsDirectory.path + File.separator)) {
        throw IllegalArgumentException("Bundled asset path is outside the assets directory")
    }
    if (!asset.isFile) {
        throw IllegalArgumentException("Bundled asset not found: $path")
    }
    return asset
}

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
            val relativePath = args.firstOrNull() as? String
                ?: throw IllegalArgumentException("Missing bundled asset path")
            val asset = File(assetsDirectory, relativePath).canonicalFile
            if (!asset.path.startsWith(assetsDirectory.path + File.separator)) {
                throw IllegalArgumentException("Bundled asset path is outside the assets directory")
            }
            if (!asset.isFile) {
                throw IllegalArgumentException("Bundled asset not found: $relativePath")
            }
            Base64.encodeToString(asset.readBytes(), Base64.NO_WRAP)
        }
    }
}

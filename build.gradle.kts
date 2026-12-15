import groovy.json.JsonSlurper
import java.io.File
import org.gradle.api.tasks.bundling.Zip

allprojects {
    group = "user.n14p5g"
    version = "1.0.0"
}

tasks.register<Delete>("clean") {
    delete(layout.buildDirectory)
}

data class PluginPackage(
    val directory: File,
    val id: String,
    val version: String,
    val script: String?,
    val androidPath: String?,
)

val pluginPackages = file("plugins").listFiles().orEmpty()
    .filter { it.isDirectory }
    .mapNotNull { directory ->
        val manifestFile = File(directory, "manifest.json")
        if (!manifestFile.isFile) return@mapNotNull null

        val manifest = JsonSlurper().parse(manifestFile) as? Map<*, *>
            ?: throw GradleException("Invalid plugin manifest: $manifestFile")
        val id = manifest["id"] as? String
            ?: throw GradleException("$manifestFile is missing a string 'id'")
        val version = manifest["version"] as? String
            ?: throw GradleException("$manifestFile is missing a string 'version'")
        val dist = manifest["dist"] as? Map<*, *> ?: emptyMap<Any?, Any?>()
        val android = dist["android"] as? Map<*, *>

        PluginPackage(
            directory = directory,
            id = id,
            version = version,
            script = dist["script"] as? String,
            androidPath = android?.get("path") as? String,
        )
    }

fun taskSuffix(name: String): String =
    name.split(Regex("[^A-Za-z0-9]"))
        .filter(String::isNotEmpty)
        .joinToString("") { it.replaceFirstChar(Char::uppercase) }

val cleanDist = tasks.register<Delete>("cleanDist") {
    delete(layout.buildDirectory.dir("dist"))
}

val packageAllPlugins = tasks.register("packageAllPlugins") {
    group = "build"
    description = "Builds and packages every plugin into build/dist."
}

pluginPackages.forEach { plugin ->
    val packageTask = tasks.register<Zip>("package${taskSuffix(plugin.directory.name)}") {
        group = "build"
        description = "Packages ${plugin.id} into a distributable ZIP."
        dependsOn(cleanDist)
        from(File(plugin.directory, "manifest.json"))

        plugin.script?.let { script ->
            val bundle = File(plugin.directory, "build/js/index.js")
            doFirst {
                if (!bundle.isFile) {
                    throw GradleException(
                        "Missing JS bundle for ${plugin.id}: run 'bun run build -- ${plugin.directory.name}' first.",
                    )
                }
            }
            from(bundle) {
                val targetDirectory = script.substringBeforeLast('/', "")
                if (targetDirectory.isNotEmpty()) into(targetDirectory)
                rename { script.substringAfterLast('/') }
            }
        }

        plugin.androidPath?.let { androidPath ->
            val modulePath = when (plugin.id) {
                "customfonts", "customemojis", "customthemes" -> ":plugins:bundled-assets"
                else -> ":plugins:${plugin.directory.name}"
            }
            val nativeProject = findProject(modulePath)
                ?: throw GradleException("$modulePath is required by ${plugin.id}'s manifest")
            dependsOn("$modulePath:dexJar")
            from(nativeProject.layout.buildDirectory.file("outputs/plugin/plugin.jar")) {
                val targetDirectory = androidPath.substringBeforeLast('/', "")
                if (targetDirectory.isNotEmpty()) into(targetDirectory)
                rename { androidPath.substringAfterLast('/') }
            }
        }

        val assets = File(plugin.directory, "assets")
        if (assets.isDirectory) from(assets) { into("assets") }

        archiveFileName.set("${plugin.id}@${plugin.version}.zip")
        destinationDirectory.set(layout.buildDirectory.dir("dist"))
    }
    packageAllPlugins.configure { dependsOn(packageTask) }
}
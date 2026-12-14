import java.io.File
import org.gradle.api.tasks.Exec
import org.gradle.api.tasks.bundling.Zip

plugins {
    id("com.android.library") version "9.2.1"
    id("org.jetbrains.kotlin.android") version "2.4.10"
}

android {
    namespace = "user.n14p5g.filepicker"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    jvmToolchain(25)
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
        freeCompilerArgs.add("-Xjvm-default=all")
    }
}

dependencies {
    implementation("androidx.activity:activity:1.9.0")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("app.valenced:api:1.0.0")
    implementation("org.jetbrains.kotlin:kotlin-stdlib:2.4.10")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")
}

val classDirectories = files(
    layout.buildDirectory.dir("tmp/kotlin-classes/release"),
    layout.buildDirectory.dir("intermediates/javac/release/compileReleaseJavaWithJavac/classes"),
    layout.buildDirectory.dir("intermediates/javac/release/classes"),
)
val dexDirectory = layout.buildDirectory.dir("intermediates/plugin-dex")

val dexClasses = tasks.register<Exec>("dexClasses") {
    group = "build"
    dependsOn("compileReleaseKotlin", "compileReleaseJavaWithJavac")
    inputs.files(classDirectories)
    outputs.dir(dexDirectory)
}

dexClasses.configure {
    doFirst {
        val sdkRoot = System.getenv("ANDROID_SDK_ROOT")
            ?: System.getenv("ANDROID_HOME")
            ?: throw GradleException("ANDROID_SDK_ROOT or ANDROID_HOME must be set")
        val androidSdk = File(sdkRoot)
        val d8 = File(androidSdk, "build-tools/34.0.0/d8")
        val androidJar = File(androidSdk, "platforms/android-34/android.jar")
        val classFiles = classDirectories.asFileTree.matching {
            include("**/*.class")
        }.files
        if (classFiles.isEmpty()) {
            throw GradleException("No compiled classes found to dex for file-picker")
        }
        if (!d8.isFile || !androidJar.isFile) {
            throw GradleException("Android build tools 34.0.0 and platform 34 are required")
        }

        val output = dexDirectory.get().asFile
        output.deleteRecursively()
        output.mkdirs()
        dexClasses.get().commandLine(
            listOf(
                d8.absolutePath,
                "--min-api", "24",
                "--lib", androidJar.absolutePath,
                "--output", output.absolutePath,
            ) + classFiles.map { it.absolutePath },
        )
    }
}

tasks.register<Zip>("dexJar") {
    group = "build"
    description = "Builds the DEX JAR used by the plugin loader."
    dependsOn(dexClasses)
    from(dexDirectory)
    archiveFileName.set("plugin.jar")
    destinationDirectory.set(layout.buildDirectory.dir("outputs/plugin"))
}
pluginManagement {
    repositories {
        gradlePluginPortal()
        google()
        mavenCentral()
        mavenLocal()
        maven {
            url = uri("https://maven.pkg.github.com/Valenced/valenced")
            credentials {
                username = providers.gradleProperty("GitHubPackagesUsername").forUseAtConfigurationTime().orNull ?: ""
                password = providers.gradleProperty("GitHubPackagesPassword").forUseAtConfigurationTime().orNull ?: ""
            }
        }
    }
    resolutionStrategy {
        eachPlugin {
            if (requested.id.id == "com.android.application" || requested.id.id == "com.android.library") {
                useModule("com.android.tools.build:gradle:8.7.2")
            }
            if (requested.id.id == "org.jetbrains.kotlin.android") {
                useModule("org.jetbrains.kotlin:kotlin-gradle-plugin:2.0.21")
            }
        }
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        mavenLocal()
        maven {
            url = uri("https://maven.pkg.github.com/Valenced/valenced")
            credentials {
                username = providers.gradleProperty("GitHubPackagesUsername").forUseAtConfigurationTime().orNull ?: ""
                password = providers.gradleProperty("GitHubPackagesPassword").forUseAtConfigurationTime().orNull ?: ""
            }
        }
    }
    versionCatalogs {
        create("libs") {
            from(files("gradle/libs.versions.toml"))
        }
    }
}

rootProject.name = "user.n14p5g-plugins"

include("plugins:file-picker")
include("plugins:fontes-custom")
include("plugins:emojis-custom")
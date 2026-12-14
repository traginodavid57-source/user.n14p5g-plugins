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
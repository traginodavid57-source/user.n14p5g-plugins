pluginManagement {
    repositories {
        gradlePluginPortal()
        google()
        mavenCentral()
        mavenLocal()
        maven {
            url = uri("https://maven.pkg.github.com/Valenced/valenced")
            credentials {
                username = providers.gradleProperty("GitHubPackagesUsername").getOrElse("")
                password = providers.gradleProperty("GitHubPackagesPassword").getOrElse("")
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
        maven(url = "https://api.xposed.info/")
        maven {
            url = uri("https://maven.pkg.github.com/Valenced/valenced")
            credentials {
                username = providers.gradleProperty("GitHubPackagesUsername").getOrElse("")
                password = providers.gradleProperty("GitHubPackagesPassword").getOrElse("")
            }
        }
    }
}

rootProject.name = "user.n14p5g-plugins"

include("plugins:file-picker", "plugins:bundled-assets")
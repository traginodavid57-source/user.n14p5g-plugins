allprojects {
    group = "user.n14p5g"
    version = "1.0.0"
}

tasks.register("clean", Delete::class) {
    delete(rootProject.buildDir)
    subprojects.forEach { it.buildDir.also { delete(it) } }
}
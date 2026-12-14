# user.n14p5g-plugins

Valenced plugins catalog.

## Structure

```
├── plugins/
│   └── fontes-custom/          # Custom fonts plugin
├── themes/                     # Theme plugins (empty for now)
├── package.json                # JS bundling (Bun)
├── build.gradle.kts            # Native building (Gradle)
├── repo.config.json            # Repository metadata
└── .github/workflows/          # CI/CD for publishing
```

## Prerequisites

- **JDK 21+** and **Android SDK** (build-tools, platform 34)
- **Bun** or **Node.js**
- Valenced API in local Maven: run in `Valenced/valenced`:
  ```sh
  ./gradlew :core:publishToMavenLocal :android:api:publishToMavenLocal
  ```

## Build

```sh
# Install JS deps
bun install

# Build all JS bundles
bun run build

# Build all native + package all plugins
./gradlew packageAllPlugins

# Or build one plugin
./gradlew packageFontesCustom
```

## Local repository server

```sh
./gradlew packageAllPlugins
bun run serve          # http://localhost:8080
# Add http://<your-lan-ip>:8080 as a repository in Valenced
```

## Adding a plugin

1. Create `plugins/<name>/manifest.json`
2. Add `src/main/kotlin/...` for native code (optional)
3. Add `js/index.ts` for JS code (optional)
4. Add `tsconfig.json` extending `../../tsconfig.base.json`
5. Run `bun install` and build

## Publishing

Push to `main` → GitHub Actions builds, packages, and publishes to `gh-pages` branch.
The site becomes available at `https://traginodavid57-source.github.io/user.n14p5g-plugins/`

Requires `READ_PACKAGES_TOKEN` secret (PAT with `read:packages`) in repo settings.
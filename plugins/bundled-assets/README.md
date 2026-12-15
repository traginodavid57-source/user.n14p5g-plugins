# Bundled assets

`customfonts`, `customemojis`, and `customthemes` include this native helper to read files from their own extracted `assets/` directory.
Text manifests such as `defaults.json` are read as UTF-8; binary font and image assets are returned as Base64.
Each plugin copies configured defaults into its documents storage on first startup and records seeded IDs so removing a
default later does not restore it on every restart.

Add redistributable files under the matching plugin's `assets/` directory and list them in `assets/defaults.json`.
Font entries use `{ "id": "my-font", "name": "My Font", "file": "fonts/my-font.ttf" }`.
Emoji packs use `{ "id": "my-pack", "name": "My Pack", "type": "font", "file": "emoji-font.ttf" }` or
`{ "id": "my-pack", "name": "My Pack", "type": "images", "files": ["images/emoji-1f600.png"] }`.
Image filenames must use the format expected by the emoji pack loader, such as `emoji-1f600.png`.
Custom themes use `{ "id": "my-theme", "name": "My Theme", "file": "wallpapers/my-theme.jpg", "background": "#111111", "text": "#ffffff", "accent": "#5865f2", "opacity": 1, "blur": 0, "dimming": 0.7 }` entries inside a `themes` array. The wallpaper file is optional; color fields may be omitted. Icon packs use `{ "id": "my-icons", "name": "My Icons", "icons": { "SettingsIcon": "icons/settings.png" } }` entries inside `iconPacks`.

Custom Themes JSON preset exports contain both themes and icon packs. Wallpapers/icons are embedded as data URLs so the JSON file can be moved to another device.

Include the asset license and attribution when the asset's license requires it.

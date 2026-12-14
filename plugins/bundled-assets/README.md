# Bundled assets

`customfonts` and `customemojis` include this native helper to read files from their own extracted `assets/` directory.
Text manifests such as `defaults.json` are read as UTF-8; binary font and image assets are returned as Base64.
Each plugin copies configured defaults into its documents storage on first startup and records seeded IDs so removing a
default later does not restore it on every restart.

Add redistributable files under the matching plugin's `assets/` directory and list them in `assets/defaults.json`.
Font entries use `{ "id": "my-font", "name": "My Font", "file": "fonts/my-font.ttf" }`.
Emoji packs use `{ "id": "my-pack", "name": "My Pack", "type": "font", "file": "emoji-font.ttf" }` or
`{ "id": "my-pack", "name": "My Pack", "type": "images", "files": ["images/emoji-1f600.png"] }`.
Image filenames must use the format expected by the emoji pack loader, such as `emoji-1f600.png`.

Include the asset license and attribution when the asset's license requires it.

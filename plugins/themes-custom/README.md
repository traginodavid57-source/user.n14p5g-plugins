# Custom Themes

Custom Themes includes three color-only presets: Oceano, Meia-noite, and Floresta. Add wallpapers or more presets under `assets/` and list them in `assets/defaults.json`:

```json
{
  "themes": [
    {
      "id": "aurora",
      "name": "Aurora",
      "file": "wallpapers/aurora.webp",
      "background": "#111827",
      "text": "#f8fafc",
      "accent": "#8b5cf6",
      "opacity": 0.9,
      "blur": 3,
      "dimming": 0.65
    }
  ],
  "iconPacks": [
    {
      "id": "outlined",
      "name": "Outlined",
      "icons": {
        "SettingsIcon": "icons/settings.png",
        "TrashIcon": "icons/trash.png"
      }
    }
  ]
}
```

Default themes and icon packs are installed once and do not overwrite existing user data. Removing a bundled item does not restore it on every startup.

The theme editor also offers quick color swatches for the background, text, and accent fields. Tap a swatch to fill its Hex value; custom Hex values can still be entered directly.

Use **Exportar temas e ícones** to save a JSON preset, or **Importar preset JSON** to merge one into the current collection. Wallpapers and icon images are embedded in exported JSON files. Import creates new IDs when a preset would collide with an existing item.

Import/export uses the system document picker. Install or update **File Picker 1.0.7+** for both actions.

The **Wallpaper aleatório** setting enables a `Wallpaper aleatório` theme in the Valenced theme picker. Select that theme to use a random saved wallpaper; the choice is randomized at each app startup. It is unavailable until at least one saved theme has a wallpaper.

Icon packs map Valenced/Discord asset names to image files. Those names are case-sensitive, for example `SettingsIcon`. Most icons are tinted by Discord, so their silhouette is what changes.

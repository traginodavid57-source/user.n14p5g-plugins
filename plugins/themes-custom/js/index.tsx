/// <reference types="@valenced/themes-api" />
import { getAssetIdByName } from '@valenced/assets'
import Page from '@valenced/components/Page'
import { ToastActionCreators } from '@valenced/discord/actions'
import { Tokens } from '@valenced/discord/common/tokens'
import { Design } from '@valenced/discord/design'
import { FileModule } from '@valenced/discord/native'
import { callNativeMethod } from '@valenced/modules/native'
import { rm } from '@valenced/modules/native/fs'
import { pluginStorageDirFor } from '@valenced/plugins/constants'
import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { JsonStorage } from '@valenced/json-storage'
import type { PluginManifest, PluginSettingsComponent } from '@valenced/plugins/types'
import type { ThemeBase, ThemeColors, ThemesApi } from '@valenced/themes-api/types'
import type { ComponentProps } from 'react'

declare const btoa: (binary: string) => string

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'customthemes.readBundledAsset': [[relativePath: string], string]
    'customthemes.readBundledText': [[relativePath: string], string]
  }
}

const { Button, IconButton, TableRow, TableRowGroup, TableSwitchRow, TextInput } = Design
const TrashIcon = getAssetIdByName('TrashIcon')!
const FolderIcon = getAssetIdByName('FolderIcon')!
const Group = 'custom-themes'
const RANDOM_WALLPAPER_ID = '__random-wallpaper'
const MY_ICONS_ID = 'my-icons'
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i
const PRESET_COLORS = [
  { name: 'Grafite', hex: '#111827' },
  { name: 'Ardósia', hex: '#334155' },
  { name: 'Cinza', hex: '#6B7280' },
  { name: 'Branco', hex: '#F9FAFB' },
  { name: 'Vermelho', hex: '#EF4444' },
  { name: 'Laranja', hex: '#F97316' },
  { name: 'Amarelo', hex: '#F59E0B' },
  { name: 'Verde', hex: '#22C55E' },
  { name: 'Menta', hex: '#14B8A6' },
  { name: 'Azul', hex: '#3B82F6' },
  { name: 'Índigo', hex: '#6366F1' },
  { name: 'Roxo', hex: '#8B5CF6' },
  { name: 'Rosa', hex: '#EC4899' },
]

type Target = 'all' | ThemeBase
const TARGETS: Target[] = ['all', 'dark', 'darker', 'midnight', 'light']
const BASES: ThemeBase[] = ['dark', 'darker', 'midnight', 'light']
const TARGET_LABEL: Record<Target, string> = {
  all: 'Todas',
  dark: 'Dark',
  darker: 'Darker',
  midnight: 'Midnight',
  light: 'Light',
}

/** Built-in presets: tap one in the "Themes" tab to load it into the form. */
const BUILTIN_PRESETS: Array<{ name: string; background: string; text: string; accent: string }> = [
  { name: 'Roxo noturno', background: '#0F0A1E', text: '#E8E0FF', accent: '#9D7CFF' },
  { name: 'Pôr do sol', background: '#1F1015', text: '#FFE9E0', accent: '#FF7A59' },
  { name: 'Floresta', background: '#0D1A14', text: '#E0F5E9', accent: '#3DDC97' },
  { name: 'Oceano', background: '#0A1A2B', text: '#DFF1FF', accent: '#3FA9F5' },
  { name: 'Rosa neon', background: '#1A0B16', text: '#FFE3F4', accent: '#EC4899' },
  { name: 'Grafite', background: '#111827', text: '#F9FAFB', accent: '#6366F1' },
]

interface TargetColors {
  background?: string
  text?: string
  accent?: string
  /** Fine control: semantic token name -> color. */
  tokens?: Record<string, string>
}

interface ThemeEntry {
  name: string
  /** Absolute file path (copied into plugin storage) or http(s) URL. */
  wallpaper?: string
  opacity: number
  blur: number
  dimming: number
  /** Colors applied to every base ("Todas"). */
  background?: string
  text?: string
  accent?: string
  tokens?: Record<string, string>
  /** Per-base overrides, merged over the "Todas" colors. */
  bases?: Partial<Record<ThemeBase, TargetColors>>
}

interface Storage {
  themes: Record<string, ThemeEntry>
  iconPacks?: Record<string, IconPackEntry>
  randomWallpaper?: boolean
  bundledDefaults?: string[]
}

interface IconPackEntry {
  name: string
  icons: Record<string, string>
}

interface BundledTheme {
  id: string
  name: string
  file?: string
  opacity?: number
  blur?: number
  dimming?: number
  background?: string
  text?: string
  accent?: string
}

interface PresetTheme extends ThemeEntry {
  id: string
}

interface PresetIconPack extends IconPackEntry {
  id: string
}

interface FilePickerApi {
  pickFile: (mimeTypes: string[]) => Promise<string>
  readFile: (source: string) => Promise<string>
  readText?: (source: string) => Promise<string>
  saveFile?: (fileName: string, mimeType: string, contents: string) => Promise<string>
  isAvailable: boolean
}

let storage: JsonStorage<Storage>
let manifest: PluginManifest
let themes: ThemesApi
let filePicker: FilePickerApi | null = null

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const num = (s: string, fallback: number) => {
  const n = Number.parseFloat(s)
  return Number.isFinite(n) ? n : fallback
}
const isUrl = (p?: string) => !!p && /^https?:\/\//.test(p)
const isLocal = (p?: string) => !!p && !isUrl(p)

function boundedDefault(value: number | undefined, fallback: number, min: number, max: number, label: string) {
  const result = value ?? fallback
  if (!Number.isFinite(result)) throw new Error(`Invalid ${label} in bundled theme`)
  return clamp(result, min, max)
}

// ---------------------------------------------------------------------------
// Storage. Every write replaces the whole object, so keys can never be lost
// (deleting a theme used to wipe icon packs) and removed keys really go away.
//
// NOTE: do not use object-rest destructuring with a computed key
// (`const { [k]: _, ...rest } = obj`): the SWC version used by the build
// panics on it. Copy the object and `delete` the key instead.
// ---------------------------------------------------------------------------

async function readStore(): Promise<Required<Storage>> {
  const s = await storage.get()
  return {
    themes: s.themes ?? {},
    iconPacks: s.iconPacks ?? {},
    randomWallpaper: !!s.randomWallpaper,
    bundledDefaults: s.bundledDefaults ?? [],
  }
}

async function writeStore(patch: Partial<Storage>) {
  const cur = await readStore()
  await storage.set({ ...cur, ...patch }, true)
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

/** Mixes a #RRGGBB color toward black (amount < 0) or white (amount > 0). */
function shade(hex: string, amount: number) {
  const n = Number.parseInt(hex.slice(1, 7), 16)
  const target = amount < 0 ? 0 : 255
  const p = Math.abs(amount)
  const mix = (v: number) => Math.round((target - v) * p + v)
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map(v => mix(v).toString(16).padStart(2, '0'))
    .join('')}`
}

function hexToHsl(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1, 7), 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1))
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h = (h * 60 + 360) % 360
  }
  return [h, s, l]
}

function hslToHex(h: number, s: number, l: number) {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return `#${[r, g, b]
    .map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0'))
    .join('')}`
}

/**
 * Coarse mapping by token-name prefix (same idea as the official example theme),
 * then explicit per-token colors on top.
 */
function semanticFor(c: TargetColors): Record<string, string> {
  const semantic: Record<string, string> = {}

  for (const name of Object.keys(Tokens.SemanticColor)) {
    if (c.accent && /BRAND|ACCENT/.test(name)) {
      semantic[name] = c.accent
    } else if (
      c.text &&
      name.startsWith('TEXT_') &&
      !/LINK|DANGER|WARNING|POSITIVE|CRITICAL|FEEDBACK|STATUS/.test(name)
    ) {
      semantic[name] = /MUTED|SUBTLE|SECONDARY|TERTIARY/.test(name) ? `${c.text.slice(0, 7)}b3` : c.text
    } else if (c.background && /^(BG_BASE|BACKGROUND_)/.test(name)) {
      const bg = c.background.slice(0, 7)
      semantic[name] = /TERTIARY/.test(name)
        ? shade(bg, -0.25)
        : /SECONDARY/.test(name)
          ? shade(bg, -0.12)
          : bg
    }
  }

  return Object.assign(semantic, c.tokens)
}

function buildColors(t: ThemeEntry): ThemeColors {
  const semantic: Partial<Record<ThemeBase, Record<string, string>>> = {}

  for (const base of BASES) {
    const own = t.bases?.[base] ?? {}
    const sem = semanticFor({
      background: own.background ?? t.background,
      text: own.text ?? t.text,
      accent: own.accent ?? t.accent,
      tokens: { ...t.tokens, ...own.tokens },
    })
    if (Object.keys(sem).length) semantic[base] = sem
  }

  return Object.keys(semantic).length ? { semantic } : {}
}

/** Validates (throws on invalid colors) and strips empty values. Unknown token names are dropped. */
function cleanTarget(c: TargetColors | undefined, where: string): TargetColors | undefined {
  if (!c || typeof c !== 'object') return undefined
  const out: TargetColors = {}

  for (const key of ['background', 'text', 'accent'] as const) {
    const v = typeof c[key] === 'string' ? c[key]!.trim() : ''
    if (!v) continue
    if (!HEX.test(v)) throw new Error(`Cor inválida em "${key}" (${where}). Use #RRGGBB.`)
    out[key] = v
  }

  const tokens: Record<string, string> = {}
  for (const [name, value] of Object.entries(c.tokens ?? {})) {
    const v = typeof value === 'string' ? value.trim() : ''
    if (!v || !(name in Tokens.SemanticColor)) continue
    if (!HEX.test(v)) throw new Error(`Cor inválida no token ${name} (${where}).`)
    tokens[name] = v
  }
  if (Object.keys(tokens).length) out.tokens = tokens

  return Object.keys(out).length ? out : undefined
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

function registerEntry(id: string, t: ThemeEntry) {
  themes.registerTheme(Group, id, {
    name: t.name,
    description: 'Tema personalizado',
    getColors: () => buildColors(t),
    background: t.wallpaper
      ? { path: t.wallpaper, opacity: t.opacity, blur: t.blur, dimming: t.dimming }
      : undefined,
  })
}

function registerIconPack(id: string, pack: IconPackEntry) {
  themes.registerIconPack(Group, id, { name: pack.name, icons: pack.icons })
}

function registerRandomWallpaper(saved: Record<string, ThemeEntry>) {
  const candidates = Object.values(saved).filter(entry => entry.wallpaper)
  if (!candidates.length) return
  const selected = candidates[Math.floor(Math.random() * candidates.length)]
  if (!selected.wallpaper) return
  themes.registerTheme(Group, RANDOM_WALLPAPER_ID, {
    name: 'Wallpaper aleatório',
    description: 'Escolhe um wallpaper aleatório a cada inicialização.',
    getColors: () => ({}),
    background: {
      path: selected.wallpaper,
      opacity: selected.opacity,
      blur: selected.blur,
      dimming: selected.dimming,
    },
  })
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const readBundledAsset = (path: string) => callNativeMethod('customthemes.readBundledAsset', [path])
const readBundledText = (path: string) => callNativeMethod('customthemes.readBundledText', [path])

async function readBase64(source: string) {
  if (isUrl(source)) {
    const res = await fetch(source)
    if (!res.ok) throw new Error(`Erro ${res.status}`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(bin)
  }
  if (source.startsWith('content://') || source.startsWith('file://'))
    return filePicker?.readFile(source) ?? Promise.reject(new Error('Plugin file-picker não disponível'))
  return FileModule.readFile(source, 'base64')
}

function extensionOf(base64: string) {
  if (base64.startsWith('R0lGOD')) return 'gif'
  if (base64.startsWith('UklGR')) return 'webp'
  if (base64.startsWith('/9j/')) return 'jpg'
  return 'png'
}

function mimeTypeOf(extension: string) {
  if (extension === 'jpg') return 'image/jpeg'
  return `image/${extension}`
}

/** Writes an image into the plugin's storage and returns its absolute path. */
async function writeImage(folder: string, name: string, base64: string) {
  const { DocumentsDirPath } = FileModule.getConstants()
  const path = `${pluginStorageDirFor(manifest.id)}/${folder}/${name}.${extensionOf(base64)}`
  await FileModule.writeFile('documents', path.slice(DocumentsDirPath.length + 1), base64, 'base64')
  return path
}

/** URLs are used as-is; anything else is copied into the plugin's storage. */
async function saveWallpaper(id: string, source: string) {
  if (isUrl(source)) return source
  return writeImage('wallpapers', `${id}-${Date.now()}`, await readBase64(source))
}

async function exportImage(path: string) {
  if (isUrl(path)) return path
  const base64 = await FileModule.readFile(path, 'base64')
  return `data:${mimeTypeOf(extensionOf(base64))};base64,${base64}`
}

/** Wallpapers may stay as URLs; icons must be local files, so URLs are downloaded. */
async function importImage(id: string, category: 'wallpapers' | 'icons', value: string) {
  if (isUrl(value)) {
    if (category === 'wallpapers') return value
    return writeImage(category, id, await readBase64(value))
  }
  const match = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(value)
  if (!match) throw new Error('Imagem do preset inválida')
  return writeImage(category, id, match[1])
}

function uniqueId(base: string, used: Set<string>) {
  let id = slug(base) || 'preset'
  for (let suffix = 2; used.has(id); suffix++) id = `${slug(base) || 'preset'}-${suffix}`
  used.add(id)
  return id
}

// ---------------------------------------------------------------------------
// Bundled defaults / presets import & export
// ---------------------------------------------------------------------------

async function installBundledDefaults() {
  const { themes: defaults, iconPacks: bundledIconPacks = [] } = JSON.parse(
    await readBundledText('defaults.json'),
  ) as {
    themes: BundledTheme[]
    iconPacks?: Array<{ id: string; name: string; icons: Record<string, string> }>
  }
  if (!Array.isArray(defaults)) throw new Error('Invalid bundled themes manifest')
  if (!Array.isArray(bundledIconPacks)) throw new Error('Invalid bundled icon packs manifest')

  const current = await readStore()
  const saved = { ...current.themes }
  const iconPacks = { ...current.iconPacks }
  const seeded = new Set(current.bundledDefaults)
  let changed = false

  for (const bundled of defaults) {
    if (
      typeof bundled.id !== 'string' ||
      !/^[a-z0-9-]+$/.test(bundled.id) ||
      typeof bundled.name !== 'string' ||
      !bundled.name.trim()
    )
      throw new Error(`Invalid bundled theme entry: ${bundled.id}`)

    const seedId = `theme:${bundled.id}`
    if (seeded.has(seedId)) continue

    seeded.add(seedId)
    changed = true
    if (saved[bundled.id]) continue

    const colors = {
      background: bundled.background,
      text: bundled.text,
      accent: bundled.accent,
    }
    for (const [label, value] of Object.entries(colors))
      if (value && !HEX.test(value)) throw new Error(`Invalid ${label} color in bundled theme ${bundled.id}`)

    let wallpaper: string | undefined
    if (bundled.file) {
      if (typeof bundled.file !== 'string')
        throw new Error(`Invalid wallpaper file in bundled theme ${bundled.id}`)
      wallpaper = await writeImage(
        'wallpapers',
        `${bundled.id}-${Date.now()}`,
        await readBundledAsset(bundled.file),
      )
    }

    saved[bundled.id] = {
      name: bundled.name.trim(),
      wallpaper,
      opacity: boundedDefault(bundled.opacity, 1, 0, 1, 'opacity'),
      blur: boundedDefault(bundled.blur, 0, 0, 100, 'blur'),
      dimming: boundedDefault(bundled.dimming, 0.7, 0, 1, 'dimming'),
      background: colors.background,
      text: colors.text,
      accent: colors.accent,
    }
  }

  for (const bundled of bundledIconPacks) {
    if (!/^[a-z0-9-]+$/.test(bundled.id) || !bundled.name?.trim() || !bundled.icons)
      throw new Error(`Invalid bundled icon pack entry: ${bundled.id}`)

    const seedId = `icon-pack:${bundled.id}`
    if (seeded.has(seedId)) continue

    seeded.add(seedId)
    changed = true
    if (iconPacks[bundled.id]) continue

    const icons: Record<string, string> = {}
    for (const [assetName, file] of Object.entries(bundled.icons)) {
      if (!/^[A-Za-z0-9_]+$/.test(assetName) || typeof file !== 'string')
        throw new Error(`Invalid icon entry in bundled pack ${bundled.id}: ${assetName}`)
      icons[assetName] = await writeImage(`icons/${bundled.id}`, assetName, await readBundledAsset(file))
    }
    iconPacks[bundled.id] = { name: bundled.name.trim(), icons }
  }

  if (changed) await writeStore({ themes: saved, iconPacks, bundledDefaults: [...seeded] })
}

async function exportPreset() {
  if (!filePicker?.isAvailable || !filePicker.saveFile)
    throw new Error('Atualize o plugin File Picker para exportar presets.')

  const current = await readStore()
  const preset = {
    format: 1,
    themes: await Promise.all(
      Object.entries(current.themes).map(async ([id, entry]) => ({
        id,
        ...entry,
        wallpaper: entry.wallpaper ? await exportImage(entry.wallpaper) : undefined,
      })),
    ),
    iconPacks: await Promise.all(
      Object.entries(current.iconPacks).map(async ([id, pack]) => ({
        id,
        name: pack.name,
        icons: Object.fromEntries(
          await Promise.all(
            Object.entries(pack.icons).map(async ([name, path]) => [name, await exportImage(path)]),
          ),
        ),
      })),
    ),
  }
  await filePicker.saveFile('custom-themes-preset.json', 'application/json', JSON.stringify(preset, null, 2))
}

async function importPreset() {
  if (!filePicker?.isAvailable || !filePicker.readText)
    throw new Error('Atualize o plugin File Picker para importar presets.')
  const source = await filePicker.pickFile(['application/json', 'text/plain'])
  const contents = await filePicker.readText(source)
  const parsed = JSON.parse(contents) as {
    format?: number
    themes?: Array<PresetTheme>
    iconPacks?: Array<PresetIconPack>
  }
  if (
    parsed.format !== 1 ||
    !Array.isArray(parsed.themes) ||
    (parsed.iconPacks !== undefined && !Array.isArray(parsed.iconPacks))
  )
    throw new Error('Preset inválido ou versão não suportada')

  const current = await readStore()
  const importedThemes = { ...current.themes }
  const importedIconPacks = { ...current.iconPacks }
  const usedThemeIds = new Set(Object.keys(importedThemes))
  const usedIconPackIds = new Set(Object.keys(importedIconPacks))
  const newThemeIds: string[] = []
  const newIconPackIds: string[] = []

  for (const preset of parsed.themes) {
    if (!preset || typeof preset.name !== 'string' || !preset.name.trim())
      throw new Error('Preset contém um tema sem nome')
    for (const [label, value, max] of [
      ['opacity', preset.opacity, 1],
      ['blur', preset.blur, 100],
      ['dimming', preset.dimming, 1],
    ] as const)
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max))
        throw new Error(`${label} inválido no preset "${preset.name}"`)

    const all = cleanTarget(
      { background: preset.background, text: preset.text, accent: preset.accent, tokens: preset.tokens },
      preset.name,
    )
    const bases: Partial<Record<ThemeBase, TargetColors>> = {}
    if (preset.bases && typeof preset.bases === 'object' && !Array.isArray(preset.bases))
      for (const base of BASES) {
        const clean = cleanTarget(preset.bases[base], `${preset.name} / ${base}`)
        if (clean) bases[base] = clean
      }

    const id = uniqueId(preset.id || preset.name, usedThemeIds)
    const wallpaper = preset.wallpaper ? await importImage(id, 'wallpapers', preset.wallpaper) : undefined
    importedThemes[id] = {
      name: preset.name.trim(),
      wallpaper,
      opacity: boundedDefault(preset.opacity, 1, 0, 1, 'opacity'),
      blur: boundedDefault(preset.blur, 0, 0, 100, 'blur'),
      dimming: boundedDefault(preset.dimming, 0.7, 0, 1, 'dimming'),
      background: all?.background,
      text: all?.text,
      accent: all?.accent,
      tokens: all?.tokens,
      bases: Object.keys(bases).length ? bases : undefined,
    }
    newThemeIds.push(id)
  }

  for (const preset of parsed.iconPacks ?? []) {
    if (
      !preset ||
      typeof preset.name !== 'string' ||
      !preset.name.trim() ||
      typeof preset.icons !== 'object' ||
      preset.icons === null ||
      Array.isArray(preset.icons)
    )
      throw new Error('Preset contém um pacote de ícones inválido')

    const id = uniqueId(preset.id || preset.name, usedIconPackIds)
    const icons: Record<string, string> = {}
    for (const [name, image] of Object.entries(preset.icons)) {
      if (!/^[A-Za-z0-9_]+$/.test(name) || typeof image !== 'string')
        throw new Error(`Ícone inválido no pacote "${preset.name}"`)
      icons[name] = await importImage(`${id}/${name}`, 'icons', image)
    }
    importedIconPacks[id] = { name: preset.name.trim(), icons }
    newIconPackIds.push(id)
  }

  await writeStore({ themes: importedThemes, iconPacks: importedIconPacks })

  // Only register what is new; existing ids are already registered.
  for (const id of newThemeIds)
    try {
      registerEntry(id, importedThemes[id])
    } catch {}
  for (const id of newIconPackIds)
    try {
      registerIconPack(id, importedIconPacks[id])
    } catch {}
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

const notify = (text: string, critical = false) =>
  ToastActionCreators.open('CUSTOM_THEMES_TOAST', critical ? { text, variant: 'critical' } : { text })

const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), true)

const ignoreCancel = (e: unknown) => {
  if (!(e instanceof Error) || !/cancel/i.test(e.message)) fail(e)
}

interface ColorPaletteProps {
  label: string
  value: string
  onSelect: (hex: string) => void
}

function ColorPalette({ label, value, onSelect }: ColorPaletteProps) {
  return (
    <View style={{ marginTop: 4, marginBottom: 8 }}>
      <Text style={{ color: '#B5BAC1', fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', paddingVertical: 4 }}>
          {PRESET_COLORS.map(color => {
            const selected = value.toLowerCase() === color.hex.toLowerCase()
            return (
              <Pressable
                key={color.hex}
                accessibilityRole="button"
                accessibilityLabel={`${color.name}, ${color.hex}`}
                accessibilityState={{ selected }}
                onPress={() => onSelect(color.hex)}
                style={{ width: 48, alignItems: 'center', marginRight: 8 }}
              >
                <View
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 15,
                    backgroundColor: color.hex,
                    borderWidth: selected ? 3 : 1,
                    borderColor: selected ? '#5865F2' : '#6D6F78',
                  }}
                />
                <Text style={{ color: '#B5BAC1', fontSize: 10, marginTop: 3 }}>{color.name}</Text>
              </Pressable>
            )
          })}
        </View>
      </ScrollView>
    </View>
  )
}

const TWEAKS: Array<[string, number, number, number]> = [
  ['Matiz −', -15, 0, 0],
  ['Matiz +', 15, 0, 0],
  ['Claro −', 0, 0, -0.05],
  ['Claro +', 0, 0, 0.05],
  ['Cor −', 0, -0.1, 0],
  ['Cor +', 0, 0.1, 0],
]

/** Color input without requiring hex: swatches, +/- buttons for hue/lightness/saturation, or hex. */
function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  const valid = HEX.test(value)
  const base = valid ? value.slice(0, 7) : '#808080'

  const tweak = (dh: number, ds: number, dl: number) => {
    const [h, s, l] = hexToHsl(base)
    onChange(hslToHex((h + dh + 360) % 360, clamp(s + ds, 0, 1), clamp(l + dl, 0, 1)))
  }

  return (
    <View style={{ marginTop: 4 }}>
      <TextInput label={label} value={value} onChange={onChange} placeholder="#RRGGBB (opcional)" size="md" />
      <View
        style={{
          height: 22,
          borderRadius: 8,
          marginTop: 6,
          backgroundColor: valid ? value : 'transparent',
          borderWidth: 1,
          borderColor: '#6D6F78',
        }}
      />
      <ColorPalette label="Sugestões" value={value} onSelect={onChange} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {TWEAKS.map(([text, dh, ds, dl]) => (
          <Button
            key={text}
            text={text}
            size="sm"
            variant="secondary"
            onPress={() => tweak(dh, ds, dl)}
            style={{ margin: 2 }}
          />
        ))}
        {value ? (
          <Button text="Limpar" size="sm" variant="secondary" onPress={() => onChange('')} style={{ margin: 2 }} />
        ) : null}
      </View>
    </View>
  )
}

function ButtonRow<T extends string>({
  items,
  value,
  onSelect,
}: {
  items: Array<[T, string]>
  value: T
  onSelect: (v: T) => void
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginVertical: 6 }}>
      {items.map(([key, label]) => (
        <Button
          key={key}
          text={label}
          size="sm"
          variant={value === key ? 'primary' : 'secondary'}
          onPress={() => onSelect(key)}
          style={{ marginRight: 6, marginBottom: 6 }}
        />
      ))}
    </View>
  )
}

// ---------------------------------------------------------------------------
// Themes tab
// ---------------------------------------------------------------------------

interface Draft {
  id: string | null
  name: string
  wallpaper?: string
  opacity: string
  blur: string
  dimming: string
  all: TargetColors
  bases: Partial<Record<ThemeBase, TargetColors>>
}

const emptyDraft = (): Draft => ({
  id: null,
  name: '',
  opacity: '1',
  blur: '0',
  dimming: '0.7',
  all: {},
  bases: {},
})

function draftFrom(id: string | null, t: Partial<ThemeEntry> & { name: string }): Draft {
  return {
    id,
    name: t.name,
    wallpaper: t.wallpaper,
    opacity: String(t.opacity ?? 1),
    blur: String(t.blur ?? 0),
    dimming: String(t.dimming ?? 0.7),
    all: { background: t.background, text: t.text, accent: t.accent, tokens: { ...t.tokens } },
    bases: JSON.parse(JSON.stringify(t.bases ?? {})),
  }
}

function ThemesTab({ entries }: { entries: Array<[string, ThemeEntry]> }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [target, setTarget] = useState<Target>('all')
  const [source, setSource] = useState('')
  const [clearWallpaper, setClearWallpaper] = useState(false)
  const [tokenFilter, setTokenFilter] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const editingId = draft.id
  const set = (p: Partial<Draft>) => setDraft(d => ({ ...d, ...p }))

  const tc: TargetColors = target === 'all' ? draft.all : (draft.bases[target] ?? {})
  const setTC = (p: Partial<TargetColors>) =>
    setDraft(d =>
      target === 'all'
        ? { ...d, all: { ...d.all, ...p } }
        : { ...d, bases: { ...d.bases, [target]: { ...(d.bases[target] ?? {}), ...p } } },
    )

  const reset = () => {
    setDraft(emptyDraft())
    setTarget('all')
    setSource('')
    setClearWallpaper(false)
    setTokenFilter('')
    setToken(null)
  }

  const load = (id: string | null, t: Partial<ThemeEntry> & { name: string }) => {
    setDraft(draftFrom(id, t))
    setTarget('all')
    setSource('')
    setClearWallpaper(false)
    setTokenFilter('')
    setToken(null)
  }

  const pickWallpaper = async () => {
    if (!filePicker?.isAvailable) {
      fail(new Error('Instale o plugin "File Picker" para escolher arquivos locais.'))
      return
    }
    setBusy(true)
    try {
      setSource(await filePicker.pickFile(['image/*']))
    } catch (e) {
      ignoreCancel(e)
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const name = draft.name.trim()
    if (!name) throw new Error('Dê um nome ao tema.')

    const all = cleanTarget(draft.all, 'Todas') ?? {}
    const bases: Partial<Record<ThemeBase, TargetColors>> = {}
    for (const base of BASES) {
      const clean = cleanTarget(draft.bases[base], TARGET_LABEL[base])
      if (clean) bases[base] = clean
    }

    const cur = await readStore()
    let id = draft.id
    if (!id) {
      const base = slug(name) || 'tema'
      id = base
      for (let i = 2; cur.themes[id] || id === RANDOM_WALLPAPER_ID; i++) id = `${base}-${i}`
    }

    const previous = cur.themes[id]?.wallpaper
    let wallpaper = clearWallpaper ? undefined : (draft.wallpaper ?? previous)
    if (source.trim()) wallpaper = await saveWallpaper(id, source.trim())
    if (isLocal(previous) && previous !== wallpaper) await rm(previous!).catch(() => {})

    const entry: ThemeEntry = {
      name,
      wallpaper,
      opacity: clamp(num(draft.opacity, 1), 0, 1),
      blur: clamp(num(draft.blur, 0), 0, 100),
      dimming: clamp(num(draft.dimming, 0.7), 0, 1),
      background: all.background,
      text: all.text,
      accent: all.accent,
      tokens: all.tokens,
      bases: Object.keys(bases).length ? bases : undefined,
    }

    await writeStore({ themes: { ...cur.themes, [id]: entry } })
    try {
      registerEntry(id, entry)
    } catch {}
    notify(editingId ? 'Tema salvo. Recarregue o app para aplicar mudanças.' : 'Tema criado. Escolha em Temas.')
    reset()
  }

  const onSave = () => {
    setBusy(true)
    save()
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const remove = async (id: string) => {
    const cur = await readStore()
    const rest = { ...cur.themes }
    const wallpaper = rest[id]?.wallpaper
    delete rest[id]
    await writeStore({ themes: rest })
    if (isLocal(wallpaper)) await rm(wallpaper!).catch(() => {})
    if (editingId === id) reset()
    notify('Tema removido. Recarregue o app para sumir da lista.')
  }

  const duplicate = () => {
    const keepsLocal = isLocal(draft.wallpaper)
    setDraft(d => ({ ...d, id: null, name: `${d.name} (cópia)`, wallpaper: keepsLocal ? undefined : d.wallpaper }))
    setSource('')
    notify(keepsLocal ? 'Duplicado sem o wallpaper local (escolha outro se quiser).' : 'Duplicado. Salve para criar.')
  }

  const removeToken = (name: string) => {
    const rest = { ...(tc.tokens ?? {}) }
    delete rest[name]
    setTC({ tokens: rest })
    if (token === name) setToken(null)
  }

  const tokenNames = Object.keys(Tokens.SemanticColor)
  const query = tokenFilter.trim().toUpperCase()
  const matches = query.length >= 2 ? tokenNames.filter(n => n.includes(query)).slice(0, 8) : []
  const setTokens = Object.entries(tc.tokens ?? {}).filter(([, v]) => v)

  return (
    <>
      <TableRowGroup title="Presets (toque para usar)">
        {BUILTIN_PRESETS.map(p => (
          <TableRow
            key={p.name}
            label={p.name}
            subLabel={`${p.background} · ${p.text} · ${p.accent}`}
            onPress={() => load(null, { ...p })}
          />
        ))}
      </TableRowGroup>

      <TextInput label="Nome do tema" value={draft.name} onChange={name => set({ name })} size="md" />
      <TextInput
        label="Wallpaper (URL ou arquivo)"
        value={source}
        onChange={setSource}
        placeholder={editingId ? 'Vazio mantém o wallpaper atual' : 'https://.../imagem.gif'}
        size="md"
      />
      {filePicker?.isAvailable && (
        <Button
          text="Escolher imagem"
          variant="secondary"
          icon={FolderIcon}
          disabled={busy}
          onPress={pickWallpaper}
          style={{ marginTop: 8 }}
        />
      )}
      {editingId && (
        <Button
          text={clearWallpaper ? 'Wallpaper será removido' : 'Remover wallpaper atual'}
          variant="secondary"
          onPress={() => setClearWallpaper(v => !v)}
          style={{ marginTop: 8 }}
        />
      )}
      <TextInput
        label="Opacidade da imagem (0 a 1)"
        value={draft.opacity}
        onChange={opacity => set({ opacity })}
        size="md"
      />
      <TextInput label="Blur (0 a 100)" value={draft.blur} onChange={blur => set({ blur })} size="md" />
      <TextInput
        label="Escurecimento das superfícies (0 a 1)"
        value={draft.dimming}
        onChange={dimming => set({ dimming })}
        size="md"
      />

      <TableRow label="Cores" subLabel="Escolha em qual base aplicar. Bases específicas sobrescrevem 'Todas'." disabled />
      <ButtonRow
        items={TARGETS.map(t => [t, TARGET_LABEL[t]] as [Target, string])}
        value={target}
        onSelect={setTarget}
      />
      <ColorField label="Cor de fundo" value={tc.background ?? ''} onChange={background => setTC({ background })} />
      <ColorField label="Cor do texto" value={tc.text ?? ''} onChange={text => setTC({ text })} />
      <ColorField label="Cor de destaque" value={tc.accent ?? ''} onChange={accent => setTC({ accent })} />

      <TableRow label="Controle fino (avançado)" subLabel={`Cores por token — ${TARGET_LABEL[target]}`} disabled />
      <TextInput
        label="Buscar token"
        value={tokenFilter}
        onChange={setTokenFilter}
        placeholder="Ex.: TEXT_DEFAULT, BG_BASE"
        size="md"
      />
      {!!matches.length && (
        <TableRowGroup title="Resultados">
          {matches.map(n => (
            <TableRow key={n} label={n} onPress={() => setToken(n)} />
          ))}
        </TableRowGroup>
      )}
      {token && (
        <ColorField
          label={token}
          value={tc.tokens?.[token] ?? ''}
          onChange={v => setTC({ tokens: { ...tc.tokens, [token]: v } })}
        />
      )}
      {!!setTokens.length && (
        <TableRowGroup title="Tokens definidos (toque para editar)">
          {setTokens.map(([n, v]) => (
            <TableRow
              key={n}
              label={n}
              subLabel={v}
              onPress={() => setToken(n)}
              trailing={
                <IconButton
                  icon={TrashIcon}
                  size="sm"
                  variant="destructive"
                  onPress={() => removeToken(n)}
                />
              }
            />
          ))}
        </TableRowGroup>
      )}

      <Button
        text={editingId ? 'Salvar alterações' : 'Criar tema'}
        variant="primary"
        disabled={busy || !draft.name.trim()}
        onPress={onSave}
        style={{ marginTop: 8 }}
      />
      {editingId && (
        <>
          <Button text="Duplicar como novo" variant="secondary" onPress={duplicate} style={{ marginTop: 8 }} />
          <Button text="Cancelar edição" variant="secondary" onPress={reset} style={{ marginTop: 8 }} />
        </>
      )}

      <TableRowGroup title="Meus temas (toque para editar)">
        {!entries.length && <TableRow label="Nenhum tema criado" disabled />}
        {entries.map(([id, t]) => (
          <TableRow
            key={id}
            label={t.name}
            onPress={() => load(id, t)}
            trailing={
              <IconButton
                icon={TrashIcon}
                size="sm"
                variant="destructive"
                onPress={() => remove(id).catch(fail)}
              />
            }
          />
        ))}
      </TableRowGroup>
    </>
  )
}

// ---------------------------------------------------------------------------
// Icons tab
// ---------------------------------------------------------------------------

function IconsTab({ iconPacks }: { iconPacks: Array<[string, IconPackEntry]> }) {
  const [assetName, setAssetName] = useState('')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)

  const myIcons = Object.entries(iconPacks.find(([id]) => id === MY_ICONS_ID)?.[1].icons ?? {})
  const otherPacks = iconPacks.filter(([id]) => id !== MY_ICONS_ID)

  const pickImage = async () => {
    if (!filePicker?.isAvailable) {
      fail(new Error('Instale o plugin "File Picker" para escolher arquivos locais.'))
      return
    }
    setBusy(true)
    try {
      setSource(await filePicker.pickFile(['image/*']))
    } catch (e) {
      ignoreCancel(e)
    } finally {
      setBusy(false)
    }
  }

  const addIcon = async () => {
    const name = assetName.trim()
    if (!/^[A-Za-z0-9_]+$/.test(name))
      throw new Error('Nome do ícone inválido. Use letras, números e _ (ex.: TrashIcon).')
    if (!source.trim()) throw new Error('Informe a imagem (URL ou arquivo).')

    const path = await writeImage(`icons/${MY_ICONS_ID}`, `${name}-${Date.now()}`, await readBase64(source.trim()))
    const cur = await readStore()
    const pack = cur.iconPacks[MY_ICONS_ID] ?? { name: 'Meus ícones', icons: {} }
    const previous = pack.icons[name]
    const next: IconPackEntry = { ...pack, icons: { ...pack.icons, [name]: path } }

    await writeStore({ iconPacks: { ...cur.iconPacks, [MY_ICONS_ID]: next } })
    if (isLocal(previous)) await rm(previous!).catch(() => {})
    try {
      registerIconPack(MY_ICONS_ID, next)
    } catch {}
    setAssetName('')
    setSource('')
    notify('Ícone salvo. Recarregue o app e selecione o pacote "Meus ícones".')
  }

  const onAdd = () => {
    setBusy(true)
    addIcon()
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const removeIcon = async (name: string) => {
    const cur = await readStore()
    const pack = cur.iconPacks[MY_ICONS_ID]
    if (!pack) return
    const icons = { ...pack.icons }
    const removed = icons[name]
    delete icons[name]
    const iconPacksNext = { ...cur.iconPacks }
    if (Object.keys(icons).length) iconPacksNext[MY_ICONS_ID] = { ...pack, icons }
    else delete iconPacksNext[MY_ICONS_ID]
    await writeStore({ iconPacks: iconPacksNext })
    if (isLocal(removed)) await rm(removed!).catch(() => {})
    notify('Ícone removido. Recarregue o app para aplicar.')
  }

  const removePack = async (id: string) => {
    const cur = await readStore()
    const iconPacksNext = { ...cur.iconPacks }
    delete iconPacksNext[id]
    await writeStore({ iconPacks: iconPacksNext })
    await rm(`${pluginStorageDirFor(manifest.id)}/icons/${id}`).catch(() => {})
    notify('Pacote de ícones removido. Recarregue o app para aplicar.')
  }

  return (
    <>
      <TableRow
        label="Adicionar ícone"
        subLabel="Use o nome do ícone do Discord (ex.: TrashIcon, FolderIcon) e uma imagem PNG."
        disabled
      />
      <TextInput
        label="Nome do ícone"
        value={assetName}
        onChange={setAssetName}
        placeholder="TrashIcon"
        size="md"
      />
      <TextInput
        label="Imagem (URL ou arquivo)"
        value={source}
        onChange={setSource}
        placeholder="https://.../icone.png"
        size="md"
      />
      {filePicker?.isAvailable && (
        <Button
          text="Escolher imagem"
          variant="secondary"
          icon={FolderIcon}
          disabled={busy}
          onPress={pickImage}
          style={{ marginTop: 8 }}
        />
      )}
      <Button
        text="Adicionar ícone"
        variant="primary"
        disabled={busy || !assetName.trim() || !source.trim()}
        onPress={onAdd}
        style={{ marginTop: 8 }}
      />

      <TableRowGroup title="Meus ícones">
        {!myIcons.length && <TableRow label="Nenhum ícone adicionado" disabled />}
        {myIcons.map(([name]) => (
          <TableRow
            key={name}
            label={name}
            trailing={
              <IconButton
                icon={TrashIcon}
                size="sm"
                variant="destructive"
                onPress={() => removeIcon(name).catch(fail)}
              />
            }
          />
        ))}
      </TableRowGroup>

      <TableRowGroup title="Pacotes importados">
        {!otherPacks.length && <TableRow label="Nenhum pacote importado" disabled />}
        {otherPacks.map(([id, pack]) => (
          <TableRow
            key={id}
            label={pack.name}
            subLabel={`${Object.keys(pack.icons).length} ícones`}
            trailing={
              <IconButton
                icon={TrashIcon}
                size="sm"
                variant="destructive"
                onPress={() => removePack(id).catch(fail)}
              />
            }
          />
        ))}
      </TableRowGroup>
    </>
  )
}

// ---------------------------------------------------------------------------
// Options tab
// ---------------------------------------------------------------------------

function OptionsTab({ randomWallpaper, hasWallpaper }: { randomWallpaper: boolean; hasWallpaper: boolean }) {
  const [busy, setBusy] = useState(false)

  const runPresetAction = (action: () => Promise<void>) => {
    setBusy(true)
    action()
      .then(() => notify('Preset processado. Recarregue o app para aplicar todas as alterações.'))
      .catch(ignoreCancel)
      .finally(() => setBusy(false))
  }

  const setRandomWallpaper = (enabled: boolean) => {
    writeStore({ randomWallpaper: enabled })
      .then(() => notify('Configuração salva. Recarregue o app para atualizar o tema aleatório.'))
      .catch(fail)
  }

  return (
    <>
      <TableSwitchRow
        label="Wallpaper aleatório"
        subLabel={
          hasWallpaper
            ? 'Ative para disponibilizar um tema que escolhe um wallpaper a cada inicialização.'
            : 'Crie ou importe um tema com wallpaper para habilitar.'
        }
        value={randomWallpaper}
        disabled={!hasWallpaper}
        onValueChange={setRandomWallpaper}
      />
      <Button
        text="Exportar temas e ícones"
        variant="secondary"
        disabled={busy || !filePicker?.saveFile}
        onPress={() => runPresetAction(exportPreset)}
        style={{ marginTop: 8 }}
      />
      <Button
        text="Importar preset JSON"
        variant="secondary"
        disabled={busy || !filePicker?.isAvailable || !filePicker.readText}
        onPress={() => runPresetAction(importPreset)}
        style={{ marginTop: 8 }}
      />
      {(!filePicker?.saveFile || !filePicker.readText) && (
        <TextInput
          label="File Picker"
          value="Atualize o plugin File Picker para a versão 1.0.7 ou mais recente para importar e exportar presets."
          isDisabled
          multiline
          size="sm"
        />
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

type Tab = 'themes' | 'icons' | 'options'
const TABS: Array<[Tab, string]> = [
  ['themes', 'Temas'],
  ['icons', 'Ícones'],
  ['options', 'Opções'],
]

type Props = ComponentProps<PluginSettingsComponent<{ jsonStorage: Storage }>>

function Settings({ api: { jsonStorage } }: Props) {
  const saved = jsonStorage.use()
  const [tab, setTab] = useState<Tab>('themes')

  const entries = Object.entries(saved?.themes ?? {})
  const iconPacks = Object.entries(saved?.iconPacks ?? {})

  return (
    <ScrollView>
      <Page>
        <ButtonRow items={TABS} value={tab} onSelect={setTab} />
        {tab === 'themes' && <ThemesTab entries={entries} />}
        {tab === 'icons' && <IconsTab iconPacks={iconPacks} />}
        {tab === 'options' && (
          <OptionsTab
            randomWallpaper={saved?.randomWallpaper ?? false}
            hasWallpaper={entries.some(([, entry]) => !!entry.wallpaper)}
          />
        )}
      </Page>
    </ScrollView>
  )
}

export default plugin<{ jsonStorage: Storage }>({
  jsonStorage: { load: true, default: { themes: {} } },
  async start(api) {
    storage = api.jsonStorage
    manifest = api.plugin.manifest
    themes = api.themes

    filePicker = (api as typeof api & { filePicker?: FilePickerApi }).filePicker ?? null

    themes.registerGroup(Group, {
      name: 'Custom Themes',
      description: 'Temas criados no plugin Custom Themes',
    })

    // A failure here (e.g. missing bundled asset) must not stop the plugin from starting.
    try {
      await installBundledDefaults()
    } catch (e) {
      console.error('[customthemes] bundled defaults failed:', e)
    }

    const { themes: saved, iconPacks, randomWallpaper } = await readStore()
    for (const [id, t] of Object.entries(saved)) registerEntry(id, t)
    for (const [id, pack] of Object.entries(iconPacks)) registerIconPack(id, pack)
    if (randomWallpaper) registerRandomWallpaper(saved)
  },
  SettingsComponent: Settings,
})

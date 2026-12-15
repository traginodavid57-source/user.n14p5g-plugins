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
import type { ThemeColors, ThemesApi } from '@valenced/themes-api/types'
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

interface ThemeEntry {
  name: string
  /** Absolute file path (copied into plugin storage) or http(s) URL. */
  wallpaper?: string
  opacity: number
  blur: number
  dimming: number
  background?: string
  text?: string
  accent?: string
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

interface ColorPaletteProps {
  label: string
  value: string
  onSelect: (hex: string) => void
}

let storage: JsonStorage<Storage>
let manifest: PluginManifest
let themes: ThemesApi
let filePicker: FilePickerApi | null = null

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function boundedDefault(value: number | undefined, fallback: number, min: number, max: number, label: string) {
  const result = value ?? fallback
  if (!Number.isFinite(result)) throw new Error(`Invalid ${label} in bundled theme`)
  return clamp(result, min, max)
}

function ColorPalette({ label, value, onSelect }: ColorPaletteProps) {
  return (
    <View style={{ marginTop: 4, marginBottom: 8 }}>
      <Text style={{ color: '#B5BAC1', fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', paddingVertical: 4 }}>
          {PRESET_COLORS.map((color) => {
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

/**
 * Coarse mapping by token-name prefix (same idea as the official example theme).
 * Accent -> *BRAND* tokens, text -> TEXT_* tokens, background -> BG_BASE_* / BACKGROUND_* tokens.
 */
function buildColors(t: ThemeEntry): ThemeColors {
  const semantic: Record<string, string> = {}

  for (const name of Object.keys(Tokens.SemanticColor)) {
    if (t.accent && /BRAND|ACCENT/.test(name)) {
      semantic[name] = t.accent
    } else if (
      t.text &&
      name.startsWith('TEXT_') &&
      !/LINK|DANGER|WARNING|POSITIVE|CRITICAL|FEEDBACK|STATUS/.test(name)
    ) {
      semantic[name] = /MUTED|SUBTLE|SECONDARY|TERTIARY/.test(name) ? `${t.text.slice(0, 7)}b3` : t.text
    } else if (t.background && /^(BG_BASE|BACKGROUND_)/.test(name)) {
      const bg = t.background.slice(0, 7)
      semantic[name] = /TERTIARY/.test(name)
        ? shade(bg, -0.25)
        : /SECONDARY/.test(name)
          ? shade(bg, -0.12)
          : bg
    }
  }

  if (!Object.keys(semantic).length) return {}
  return { semantic: { dark: semantic, darker: semantic, light: semantic, midnight: semantic } }
}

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
  const candidates = Object.values(saved).filter((entry) => entry.wallpaper)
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

const readBundledAsset = (path: string) =>
  callNativeMethod('customthemes.readBundledAsset', [path])
const readBundledText = (path: string) =>
  callNativeMethod('customthemes.readBundledText', [path])

async function installBundledDefaults() {
  const { themes: defaults, iconPacks: bundledIconPacks = [] } = JSON.parse(await readBundledText('defaults.json')) as {
    themes: BundledTheme[]
    iconPacks?: Array<{ id: string; name: string; icons: Record<string, string> }>
  }
  if (!Array.isArray(defaults)) throw new Error('Invalid bundled themes manifest')
  if (!Array.isArray(bundledIconPacks)) throw new Error('Invalid bundled icon packs manifest')

  const current = await storage.get()
  const saved = { ...current.themes }
  const iconPacks = { ...current.iconPacks }
  const seeded = new Set(current.bundledDefaults ?? [])
  const { DocumentsDirPath } = FileModule.getConstants()
  let changed = false

  for (const bundled of defaults) {
    const seedId = `theme:${bundled.id}`
    if (seeded.has(seedId)) continue
    if (
      typeof bundled.id !== 'string' ||
      !/^[a-z0-9-]+$/.test(bundled.id) ||
      typeof bundled.name !== 'string' ||
      !bundled.name.trim()
    )
      throw new Error(`Invalid bundled theme entry: ${bundled.id}`)

    seeded.add(seedId)
    changed = true
    if (saved[bundled.id]) continue

    const colors = {
      background: bundled.background,
      text: bundled.text,
      accent: bundled.accent,
    }
    for (const [label, value] of Object.entries(colors))
      if (value && !HEX.test(value))
        throw new Error(`Invalid ${label} color in bundled theme ${bundled.id}`)

    let wallpaper: string | undefined
    if (bundled.file) {
      if (typeof bundled.file !== 'string') throw new Error(`Invalid wallpaper file in bundled theme ${bundled.id}`)
      const base64 = await readBundledAsset(bundled.file)
      wallpaper = `${pluginStorageDirFor(manifest.id)}/wallpapers/${bundled.id}-${Date.now()}.${extensionOf(base64)}`
      await FileModule.writeFile(
        'documents',
        wallpaper.slice(DocumentsDirPath.length + 1),
        base64,
        'base64',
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
    const seedId = `icon-pack:${bundled.id}`
    if (seeded.has(seedId)) continue
    if (!/^[a-z0-9-]+$/.test(bundled.id) || !bundled.name?.trim() || !bundled.icons)
      throw new Error(`Invalid bundled icon pack entry: ${bundled.id}`)

    seeded.add(seedId)
    changed = true
    if (iconPacks[bundled.id]) continue

    const icons: Record<string, string> = {}
    for (const [assetName, file] of Object.entries(bundled.icons)) {
      if (!/^[A-Za-z0-9_]+$/.test(assetName) || typeof file !== 'string')
        throw new Error(`Invalid icon entry in bundled pack ${bundled.id}: ${assetName}`)
      const base64 = await readBundledAsset(file)
      const path = `${pluginStorageDirFor(manifest.id)}/icons/${bundled.id}/${assetName}.${extensionOf(base64)}`
      await FileModule.writeFile(
        'documents',
        path.slice(DocumentsDirPath.length + 1),
        base64,
        'base64',
      )
      icons[assetName] = path
    }
    iconPacks[bundled.id] = { name: bundled.name.trim(), icons }
  }

  if (changed) await storage.set({ themes: saved, iconPacks, bundledDefaults: [...seeded] })
}

async function readBase64(source: string) {
  if (/^https?:\/\//.test(source)) {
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

async function exportImage(path: string) {
  if (/^https?:\/\//.test(path)) return path
  const base64 = await FileModule.readFile(path, 'base64')
  return `data:${mimeTypeOf(extensionOf(base64))};base64,${base64}`
}

async function importImage(id: string, category: string, value: string) {
  if (/^https?:\/\//.test(value)) return value
  const match = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(value)
  if (!match) throw new Error('Imagem do preset inválida')

  const base64 = match[1]
  const extension = extensionOf(base64)
  const { DocumentsDirPath } = FileModule.getConstants()
  const path = `${pluginStorageDirFor(manifest.id)}/${category}/${id}.${extension}`
  await FileModule.writeFile(
    'documents',
    path.slice(DocumentsDirPath.length + 1),
    base64,
    'base64',
  )
  return path
}

function uniqueId(base: string, used: Set<string>) {
  let id = slug(base) || 'preset'
  for (let suffix = 2; used.has(id); suffix++) id = `${slug(base) || 'preset'}-${suffix}`
  used.add(id)
  return id
}

async function exportPreset() {
  if (!filePicker?.isAvailable || !filePicker.saveFile)
    throw new Error('Atualize o plugin File Picker para exportar presets.')

  const current = await storage.get()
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
      Object.entries(current.iconPacks ?? {}).map(async ([id, pack]) => ({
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

  const current = await storage.get()
  const importedThemes = { ...current.themes }
  const importedIconPacks = { ...current.iconPacks }
  const usedThemeIds = new Set(Object.keys(importedThemes))
  const usedIconPackIds = new Set(Object.keys(importedIconPacks))

  for (const preset of parsed.themes) {
    if (!preset || typeof preset.name !== 'string' || !preset.name.trim())
      throw new Error('Preset contém um tema sem nome')
    for (const color of [preset.background, preset.text, preset.accent])
      if (color && !HEX.test(color)) throw new Error(`Cor inválida no preset "${preset.name}"`)
    for (const [label, value, max] of [
      ['opacity', preset.opacity, 1],
      ['blur', preset.blur, 100],
      ['dimming', preset.dimming, 1],
    ] as const)
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max))
        throw new Error(`${label} inválido no preset "${preset.name}"`)

    const id = uniqueId(preset.id || preset.name, usedThemeIds)
    const wallpaper = preset.wallpaper
      ? await importImage(id, 'wallpapers', preset.wallpaper)
      : undefined
    importedThemes[id] = {
      name: preset.name.trim(),
      wallpaper,
      opacity: boundedDefault(preset.opacity, 1, 0, 1, 'opacity'),
      blur: boundedDefault(preset.blur, 0, 0, 100, 'blur'),
      dimming: boundedDefault(preset.dimming, 0.7, 0, 1, 'dimming'),
      background: preset.background,
      text: preset.text,
      accent: preset.accent,
    }
  }

  for (const preset of parsed.iconPacks ?? []) {
    if (!preset || typeof preset.name !== 'string' || !preset.name.trim() ||
      typeof preset.icons !== 'object' || preset.icons === null || Array.isArray(preset.icons))
      throw new Error('Preset contém um pacote de ícones inválido')

    const id = uniqueId(preset.id || preset.name, usedIconPackIds)
    const icons: Record<string, string> = {}
    for (const [name, image] of Object.entries(preset.icons)) {
      if (!/^[A-Za-z0-9_]+$/.test(name) || typeof image !== 'string')
        throw new Error(`Ícone inválido no pacote "${preset.name}"`)
      icons[name] = await importImage(`${id}/${name}`, 'icons', image)
    }
    importedIconPacks[id] = { name: preset.name.trim(), icons }
  }

  await storage.set({ themes: importedThemes, iconPacks: importedIconPacks })
  for (const [id, entry] of Object.entries(importedThemes)) registerEntry(id, entry)
  for (const [id, pack] of Object.entries(importedIconPacks)) registerIconPack(id, pack)
}

/** URLs are used as-is; anything else is copied into the plugin's storage. */
async function saveWallpaper(id: string, source: string) {
  if (/^https?:\/\//.test(source)) return source

  const base64 = await readBase64(source)
  const { DocumentsDirPath } = FileModule.getConstants()
  const path = `${pluginStorageDirFor(manifest.id)}/wallpapers/${id}-${Date.now()}.${extensionOf(base64)}`
  await FileModule.writeFile('documents', path.slice(DocumentsDirPath.length + 1), base64, 'base64')
  return path
}

const isLocal = (p?: string) => !!p && !/^https?:\/\//.test(p)

const notify = (text: string, critical = false) =>
  ToastActionCreators.open('CUSTOM_THEMES_TOAST', critical ? { text, variant: 'critical' } : { text })

const fail = (e: unknown) => notify(e instanceof Error ? e.message : String(e), true)

type Props = ComponentProps<PluginSettingsComponent<{ jsonStorage: Storage }>>

function Settings({ api: { jsonStorage } }: Props) {
  const saved = jsonStorage.use()
  const entries = Object.entries(saved?.themes ?? {})

  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [source, setSource] = useState('')
  const [opacity, setOpacity] = useState('1')
  const [blur, setBlur] = useState('0')
  const [dimming, setDimming] = useState('0.7')
  const [background, setBackground] = useState('')
  const [text, setText] = useState('')
  const [accent, setAccent] = useState('')
  const [clearWallpaper, setClearWallpaper] = useState(false)
  const [busy, setBusy] = useState(false)

  const reset = () => {
    setEditingId(null)
    setName('')
    setSource('')
    setOpacity('1')
    setBlur('0')
    setDimming('0.7')
    setBackground('')
    setText('')
    setAccent('')
    setClearWallpaper(false)
  }

  const load = (id: string, t: ThemeEntry) => {
    setEditingId(id)
    setName(t.name)
    setSource('')
    setOpacity(String(t.opacity))
    setBlur(String(t.blur))
    setDimming(String(t.dimming))
    setBackground(t.background ?? '')
    setText(t.text ?? '')
    setAccent(t.accent ?? '')
    setClearWallpaper(false)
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
      if (e instanceof Error && !/cancel/i.test(e.message)) fail(e)
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const colors = { background: background.trim(), text: text.trim(), accent: accent.trim() }
    for (const [label, value] of Object.entries(colors))
      if (value && !HEX.test(value)) throw new Error(`Cor inválida em "${label}". Use #RRGGBB.`)

    const cur = await storage.get()
    let id = editingId
    if (!id) {
      const base = slug(name) || 'tema'
      id = base
      for (let i = 2; cur.themes[id] || id === RANDOM_WALLPAPER_ID; i++) id = `${base}-${i}`
    }

    const previous = cur.themes[id]?.wallpaper
    let wallpaper = clearWallpaper ? undefined : previous
    if (source.trim()) wallpaper = await saveWallpaper(id, source.trim())
    if (isLocal(previous) && previous !== wallpaper) await rm(previous!).catch(() => {})

    const entry: ThemeEntry = {
      name: name.trim(),
      wallpaper,
      opacity: clamp(Number.parseFloat(opacity) || 1, 0, 1),
      blur: clamp(Number.parseFloat(blur) || 0, 0, 100),
      dimming: clamp(Number.parseFloat(dimming) || 0.7, 0, 1),
      background: colors.background || undefined,
      text: colors.text || undefined,
      accent: colors.accent || undefined,
    }

    await storage.set({ themes: { ...cur.themes, [id]: entry } })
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
    const cur = await storage.get()
    const rest = { ...cur.themes }
    const wallpaper = rest[id]?.wallpaper
    delete rest[id]
    await storage.set({ themes: rest, bundledDefaults: cur.bundledDefaults ?? [] }, true)
    if (isLocal(wallpaper)) await rm(wallpaper!).catch(() => {})
    if (editingId === id) reset()
    notify('Tema removido. Recarregue o app para sumir da lista.')
  }

  const removeIconPack = async (id: string) => {
    const current = await storage.get()
    const iconPacks = { ...current.iconPacks }
    delete iconPacks[id]
    await storage.set({ iconPacks })
    await rm(`${pluginStorageDirFor(manifest.id)}/icons/${id}`)
    notify('Pacote de ícones removido. Recarregue o app para aplicar.')
  }

  const runPresetAction = (action: () => Promise<void>) => {
    setBusy(true)
    action()
      .then(() => notify('Preset processado. Recarregue o app para aplicar todas as alterações.'))
      .catch((error: unknown) => {
        if (!(error instanceof Error) || !/cancel/i.test(error.message)) fail(error)
      })
      .finally(() => setBusy(false))
  }

  const setRandomWallpaper = (enabled: boolean) => {
    storage
      .set({ randomWallpaper: enabled })
      .then(() => notify('Configuração salva. Recarregue o app para atualizar o tema aleatório.'))
      .catch(fail)
  }

  const iconPacks = Object.entries(saved?.iconPacks ?? {})
  const randomWallpaper = saved?.randomWallpaper ?? false
  const hasWallpaper = entries.some(([, entry]) => !!entry.wallpaper)

  return (
    <ScrollView>
      <Page>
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
        <TextInput label="Nome do tema" value={name} onChange={setName} size="md" />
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
        <TextInput label="Opacidade da imagem (0 a 1)" value={opacity} onChange={setOpacity} size="md" />
        <TextInput label="Blur (0 a 100)" value={blur} onChange={setBlur} size="md" />
        <TextInput
          label="Escurecimento das superfícies (0 a 1)"
          value={dimming}
          onChange={setDimming}
          size="md"
        />
        <TextInput label="Cor de fundo (#RRGGBB)" value={background} onChange={setBackground} size="md" />
        <ColorPalette label="Sugestões para o fundo" value={background} onSelect={setBackground} />
        <TextInput label="Cor do texto (#RRGGBB)" value={text} onChange={setText} size="md" />
        <ColorPalette label="Sugestões para o texto" value={text} onSelect={setText} />
        <TextInput label="Cor de destaque (#RRGGBB)" value={accent} onChange={setAccent} size="md" />
        <ColorPalette label="Sugestões para o destaque" value={accent} onSelect={setAccent} />
        <Button
          text={editingId ? 'Salvar alterações' : 'Criar tema'}
          variant="primary"
          disabled={busy || !name.trim()}
          onPress={onSave}
          style={{ marginTop: 8 }}
        />
        {editingId && (
          <Button text="Cancelar edição" variant="secondary" onPress={reset} style={{ marginTop: 8 }} />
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
        <TableRowGroup title="Pacotes de ícones">
          {!iconPacks.length && <TableRow label="Nenhum pacote importado" disabled />}
          {iconPacks.map(([id, pack]) => (
            <TableRow
              key={id}
              label={pack.name}
              subLabel={`${Object.keys(pack.icons).length} ícones`}
              trailing={
                <IconButton
                  icon={TrashIcon}
                  size="sm"
                  variant="destructive"
                  onPress={() => removeIconPack(id).catch(fail)}
                />
              }
            />
          ))}
        </TableRowGroup>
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

    await installBundledDefaults()
    const { themes: saved, iconPacks = {}, randomWallpaper } = await storage.get()
    for (const [id, t] of Object.entries(saved)) registerEntry(id, t)
    for (const [id, pack] of Object.entries(iconPacks)) registerIconPack(id, pack)
    if (randomWallpaper) registerRandomWallpaper(saved)
  },
  SettingsComponent: Settings,
})

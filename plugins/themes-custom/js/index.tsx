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
import { ScrollView } from 'react-native'
import type { JsonStorage } from '@valenced/json-storage'
import type { PluginManifest, PluginSettingsComponent } from '@valenced/plugins/types'
import type { ThemeColors, ThemesApi } from '@valenced/themes-api/types'
import type { ComponentProps } from 'react'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'customthemes.readBundledAsset': [[relativePath: string], string]
    'customthemes.readBundledText': [[relativePath: string], string]
  }
}

const { Button, IconButton, TableRow, TableRowGroup, TextInput } = Design
const TrashIcon = getAssetIdByName('TrashIcon')!
const FolderIcon = getAssetIdByName('FolderIcon')!
const Group = 'custom-themes'
const HEX = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i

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
  bundledDefaults?: string[]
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

interface FilePickerApi {
  pickFile: (mimeTypes: string[]) => Promise<string>
  readFile: (source: string) => Promise<string>
  isAvailable: boolean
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

const readBundledAsset = (path: string) =>
  callNativeMethod('customthemes.readBundledAsset', [path])
const readBundledText = (path: string) =>
  callNativeMethod('customthemes.readBundledText', [path])

async function installBundledDefaults() {
  const { themes: defaults } = JSON.parse(await readBundledText('defaults.json')) as {
    themes: BundledTheme[]
  }
  if (!Array.isArray(defaults)) throw new Error('Invalid bundled themes manifest')

  const current = await storage.get()
  const saved = { ...current.themes }
  const seeded = new Set(current.bundledDefaults ?? [])
  const { DocumentsDirPath } = FileModule.getConstants()
  let changed = false

  for (const bundled of defaults) {
    if (seeded.has(bundled.id)) continue
    if (
      typeof bundled.id !== 'string' ||
      !/^[a-z0-9-]+$/.test(bundled.id) ||
      typeof bundled.name !== 'string' ||
      !bundled.name.trim()
    )
      throw new Error(`Invalid bundled theme entry: ${bundled.id}`)

    seeded.add(bundled.id)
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

  if (changed) await storage.set({ themes: saved, bundledDefaults: [...seeded] })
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
  const entries = Object.entries(jsonStorage.use()?.themes ?? {})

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
      for (let i = 2; cur.themes[id]; i++) id = `${base}-${i}`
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

  return (
    <ScrollView>
      <Page>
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
            icon={<IconButton icon={FolderIcon} size="sm" />}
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
        <TextInput label="Cor do texto (#RRGGBB)" value={text} onChange={setText} size="md" />
        <TextInput label="Cor de destaque (#RRGGBB)" value={accent} onChange={setAccent} size="md" />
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
    const { themes: saved } = await storage.get()
    for (const [id, t] of Object.entries(saved)) registerEntry(id, t)
  },
  SettingsComponent: Settings,
})

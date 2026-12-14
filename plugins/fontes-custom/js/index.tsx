/// <reference types="@valenced/themes-api" />
import { getAssetIdByName } from '@valenced/assets'
import Page from '@valenced/components/Page'
import { ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { FileModule } from '@valenced/discord/native'
import { callNativeMethod } from '@valenced/modules/native'
import { rm } from '@valenced/modules/native/fs'
import { pluginStorageDirFor } from '@valenced/plugins/constants'
import { useState } from 'react'
import { ScrollView } from 'react-native'
import type { JsonStorage } from '@valenced/json-storage'
import type { PluginManifest, PluginSettingsComponent } from '@valenced/plugins/types'
import type { FontVariant, ThemesApi } from '@valenced/themes-api/types'
import type { ComponentProps } from 'react'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'customfonts.readBundledAsset': [[relativePath: string], string]
    'customfonts.readBundledText': [[relativePath: string], string]
  }
}

const { Button, IconButton, TableRow, TableRowGroup, TextInput } = Design
const TrashIcon = getAssetIdByName('TrashIcon')!
const FolderIcon = getAssetIdByName('FolderIcon')!
const Group = 'custom-fonts'
const Weights = { Normal: 400, Medium: 500, Semibold: 600, Bold: 700, ExtraBold: 800 }

interface Storage {
  fonts: Record<string, { name: string; path: string }>
  bundledDefaults?: string[]
}

interface BundledFont {
  id: string
  name: string
  file: string
}

interface FilePickerApi {
  pickFile: (mimeTypes: string[]) => Promise<string>
  pickFolder: () => Promise<string>
  readFile: (source: string) => Promise<string>
  isAvailable: boolean
}

let storage: JsonStorage<Storage>
let manifest: PluginManifest
let themes: ThemesApi
let filePicker: FilePickerApi | null = null

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')

function registerFont(id: string, name: string, path: string) {
  const families: Record<string, FontVariant[]> = {}
  for (const [style, weight] of Object.entries(Weights))
    families[`ggsans-${style}`] = [
      { path, weight },
      { path, weight, italic: true },
    ]
  themes.registerFontPack(Group, id, {
    name,
    description: 'Fonte importada',
    families,
  })
}

function registerSystem() {
  const families: Record<string, 'system-ui'> = {}
  for (const style of Object.keys(Weights)) families[`ggsans-${style}`] = 'system-ui'
  themes.registerFontPack(Group, 'system', {
    name: 'Fonte do sistema',
    description: 'Usa a fonte do aparelho',
    families,
  })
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

const readBundledAsset = (path: string) =>
  callNativeMethod('customfonts.readBundledAsset', [path])
const readBundledText = (path: string) =>
  callNativeMethod('customfonts.readBundledText', [path])

async function installBundledDefaults() {
  const { fonts: defaults } = JSON.parse(await readBundledText('defaults.json')) as {
    fonts: BundledFont[]
  }
  const current = await storage.get()
  const fonts = { ...current.fonts }
  const seeded = new Set(current.bundledDefaults ?? [])
  let changed = false

  for (const font of defaults) {
    if (seeded.has(font.id)) continue
    if (!/^[a-z0-9-]+$/.test(font.id) || !font.name || !font.file)
      throw new Error(`Invalid bundled font entry: ${font.id}`)

    seeded.add(font.id)
    changed = true
    if (fonts[font.id]) continue

    const path = `${pluginStorageDirFor(manifest.id)}/fonts/${font.id}.ttf`
    const { DocumentsDirPath } = FileModule.getConstants()
    await FileModule.writeFile(
      'documents',
      path.slice(DocumentsDirPath.length + 1),
      await readBundledAsset(font.file),
      'base64',
    )
    fonts[font.id] = { name: font.name, path }
  }

  if (changed) await storage.set({ fonts, bundledDefaults: [...seeded] })
}

async function importFont(name: string, source: string) {
  const id = slug(name)
  const { DocumentsDirPath } = FileModule.getConstants()
  const path = `${pluginStorageDirFor(manifest.id)}/fonts/${id}.ttf`
  await FileModule.writeFile(
    'documents',
    path.slice(DocumentsDirPath.length + 1),
    await readBase64(source),
    'base64',
  )
  const cur = await storage.get()
  await storage.set({ fonts: { ...cur.fonts, [id]: { name, path } } })
  registerFont(id, name, path)
}

async function removeFont(id: string) {
  const cur = await storage.get()
  const rest = { ...cur.fonts }
  delete rest[id]
  await storage.set({ fonts: rest, bundledDefaults: cur.bundledDefaults ?? [] }, true)
  await rm(`${pluginStorageDirFor(manifest.id)}/fonts/${id}.ttf`)
}

const toast = (e: unknown) =>
  ToastActionCreators.open('CUSTOM_FONTS_ERROR', {
    text: e instanceof Error ? e.message : String(e),
    variant: 'critical',
  })

type Props = ComponentProps<PluginSettingsComponent<{ jsonStorage: Storage }>>

function Settings({ api: { jsonStorage } }: Props) {
  const fonts = Object.entries(jsonStorage.use()?.fonts ?? {})
  const [name, setName] = useState('')
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)

  const pickFile = async () => {
    if (!filePicker?.isAvailable) {
      toast(new Error('Plugin file-picker não instalado. Instale "File Picker" para escolher arquivos locais.'))
      return
    }
    setBusy(true)
    try {
      const uri = await filePicker.pickFile(['font/ttf', 'application/octet-stream'])
      setSource(uri)
    } catch (e) {
      if (e instanceof Error && e.message !== 'User cancelled') toast(e)
    } finally {
      setBusy(false)
    }
  }

  const add = () => {
    setBusy(true)
    importFont(name.trim(), source.trim())
      .then(() => {
        setName('')
        setSource('')
      }, toast)
      .finally(() => setBusy(false))
  }

  return (
    <ScrollView>
      <Page>
        <TextInput label="Nome da fonte" value={name} onChange={setName} size="md" />
        <TextInput
          label="URL ou arquivo .ttf"
          value={source}
          onChange={setSource}
          placeholder="https://.../fonte.ttf ou use o botão 'Escolher arquivo'"
          size="md"
        />
        {filePicker?.isAvailable && (
          <Button
            text="Escolher arquivo .ttf"
            variant="secondary"
            icon={<IconButton icon={FolderIcon} size="sm" />}
            disabled={busy}
            onPress={pickFile}
            style={{ marginTop: 8 }}
          />
        )}
        <Button
          text="Importar fonte"
          variant="primary"
          disabled={busy || !name.trim() || !source.trim()}
          onPress={add}
          style={{ marginTop: 8 }}
        />
        <TableRowGroup title="Fontes importadas">
          {!fonts.length && <TableRow label="Nenhuma fonte importada" disabled />}
          {fonts.map(([id, f]) => (
            <TableRow
              key={id}
              label={f.name}
              trailing={
                <IconButton
                  icon={TrashIcon}
                  size="sm"
                  variant="destructive"
                  onPress={() => removeFont(id).catch(toast)}
                />
              }
            />
          ))}
        </TableRowGroup>
        {!filePicker?.isAvailable && (
          <Page>
            <TextInput
              label="Dica"
              value="Instale o plugin 'File Picker' (file-picker) para escolher arquivos .ttf locais pelo seletor do sistema."
              disabled
              multiline
              size="sm"
            />
          </Page>
        )}
      </Page>
    </ScrollView>
  )
}

export default plugin<{ jsonStorage: Storage }>({
  jsonStorage: { load: true, default: { fonts: {} } },
  async start(api) {
    storage = api.jsonStorage
    manifest = api.plugin.manifest
    themes = api.themes

    filePicker = (api as typeof api & { filePicker?: FilePickerApi }).filePicker ?? null

    themes.registerGroup(Group, { name: 'Fontes Custom' })
    registerSystem()

    await installBundledDefaults()
    const { fonts } = await storage.get()
    for (const [id, f] of Object.entries(fonts)) registerFont(id, f.name, f.path)
  },
  SettingsComponent: Settings,
})
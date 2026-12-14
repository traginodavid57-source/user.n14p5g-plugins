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
import { ScrollView, useWindowDimensions } from 'react-native'
import type { JsonStorage } from '@valenced/json-storage'
import type { PluginManifest, PluginSettingsComponent } from '@valenced/plugins/types'
import type { ThemesApi } from '@valenced/themes-api/types'
import type { ComponentProps } from 'react'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'customemojis.readBundledAsset': [[relativePath: string], string]
    'customemojis.readBundledText': [[relativePath: string], string]
  }
}

const { Button, IconButton, TableRow, TableRowGroup, TextInput, SegmentedControl, useSegmentedControlState } = Design
const TrashIcon = getAssetIdByName('TrashIcon')!
const FolderIcon = getAssetIdByName('FolderIcon')!
const FontIcon = getAssetIdByName('FontIcon')!
const Group = 'custom-emojis'

// O SegmentedControl do Discord é controlado por um "state" (useSegmentedControlState)
// e recebe só { id, label } nos itens. Mantenha esta lista fora do componente.
const TYPE_ITEMS = [
  { id: 'images', label: 'Pasta de imagens (PNGs)' },
  { id: 'font', label: 'Arquivo de fonte (.ttf/.otf)' },
]

interface EmojiPack {
  id: string
  name: string
  type: 'images' | 'font'
  path: string
}

interface Storage {
  packs: Record<string, EmojiPack>
  bundledDefaults?: string[]
}

type BundledEmojiPack =
  | { id: string; name: string; type: 'font'; file: string }
  | { id: string; name: string; type: 'images'; files: string[] }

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

function registerPack(pack: EmojiPack) {
  if (pack.type === 'images') {
    themes.registerEmojiPack(Group, pack.id, {
      name: pack.name,
      images: pack.path,
    })
  } else {
    themes.registerEmojiPack(Group, pack.id, {
      name: pack.name,
      font: pack.path,
    })
  }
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
  callNativeMethod('customemojis.readBundledAsset', [path])
const readBundledText = (path: string) =>
  callNativeMethod('customemojis.readBundledText', [path])

async function installBundledDefaults() {
  const { packs: defaults } = JSON.parse(await readBundledText('defaults.json')) as {
    packs: BundledEmojiPack[]
  }
  const current = await storage.get()
  const packs = { ...current.packs }
  const seeded = new Set(current.bundledDefaults ?? [])
  const { DocumentsDirPath } = FileModule.getConstants()
  let changed = false

  for (const bundled of defaults) {
    if (seeded.has(bundled.id)) continue
    if (!/^[a-z0-9-]+$/.test(bundled.id) || !bundled.name)
      throw new Error(`Invalid bundled emoji pack entry: ${bundled.id}`)

    seeded.add(bundled.id)
    changed = true
    if (packs[bundled.id]) continue

    if (bundled.type === 'font') {
      if (!bundled.file) throw new Error(`Missing font file for bundled pack ${bundled.id}`)
      const extension = bundled.file.split('.').pop()?.toLowerCase()
      if (extension !== 'ttf' && extension !== 'otf')
        throw new Error(`Unsupported font file for bundled pack ${bundled.id}`)
      const path = `${pluginStorageDirFor(manifest.id)}/emojis/${bundled.id}.${extension}`
      await FileModule.writeFile(
        'documents',
        path.slice(DocumentsDirPath.length + 1),
        await readBundledAsset(bundled.file),
        'base64',
      )
      packs[bundled.id] = { id: bundled.id, name: bundled.name, type: 'font', path }
      continue
    }

    if (bundled.type !== 'images' || bundled.files.length === 0)
      throw new Error(`Invalid image list for bundled pack ${bundled.id}`)
    const path = `${pluginStorageDirFor(manifest.id)}/emojis/${bundled.id}`
    for (const file of bundled.files) {
      const fileName = file.split('/').pop() ?? ''
      if (!/^emoji-[0-9a-f]+\.png$/i.test(fileName))
        throw new Error(`Invalid emoji filename in bundled pack ${bundled.id}: ${fileName}`)
      await FileModule.writeFile(
        'documents',
        `${path.slice(DocumentsDirPath.length + 1)}/${fileName}`,
        await readBundledAsset(file),
        'base64',
      )
    }
    packs[bundled.id] = { id: bundled.id, name: bundled.name, type: 'images', path }
  }

  if (changed) await storage.set({ packs, bundledDefaults: [...seeded] })
}

async function importImagesPack(name: string, source: string) {
  const id = slug(name)
  const { DocumentsDirPath } = FileModule.getConstants()
  const destDir = `${pluginStorageDirFor(manifest.id)}/emojis/${id}`
  await FileModule.writeFile(
    'documents',
    destDir.slice(DocumentsDirPath.length + 1),
    await readBase64(source),
    'base64',
  )
  const pack: EmojiPack = { id, name, type: 'images', path: destDir }
  const cur = await storage.get()
  await storage.set({ packs: { ...cur.packs, [id]: pack } })
  registerPack(pack)
}

async function importFontPack(name: string, source: string) {
  const id = slug(name)
  const { DocumentsDirPath } = FileModule.getConstants()
  const destFile = `${pluginStorageDirFor(manifest.id)}/emojis/${id}.ttf`
  await FileModule.writeFile(
    'documents',
    destFile.slice(DocumentsDirPath.length + 1),
    await readBase64(source),
    'base64',
  )
  const pack: EmojiPack = { id, name, type: 'font', path: destFile }
  const cur = await storage.get()
  await storage.set({ packs: { ...cur.packs, [id]: pack } })
  registerPack(pack)
}

async function removePack(id: string) {
  const cur = await storage.get()
  const rest = { ...cur.packs }
  delete rest[id]
  await storage.set({ packs: rest, bundledDefaults: cur.bundledDefaults ?? [] }, true)
  const pack = cur.packs[id]
  if (pack.type === 'images') {
    await rm(`${pluginStorageDirFor(manifest.id)}/emojis/${id}`)
  } else {
    await rm(pack.path)
  }
}

const toast = (e: unknown) =>
  ToastActionCreators.open('CUSTOM_EMOJIS_ERROR', {
    text: e instanceof Error ? e.message : String(e),
    variant: 'critical',
  })

type Props = ComponentProps<PluginSettingsComponent<{ jsonStorage: Storage }>>

function Settings({ api: { jsonStorage } }: Props) {
  const packs = Object.entries(jsonStorage.use()?.packs ?? {})
  const [name, setName] = useState('')
  const [source, setSource] = useState('')
  const [type, setType] = useState<'images' | 'font'>('images')
  const [busy, setBusy] = useState(false)
  const { width } = useWindowDimensions()
  const typeState = useSegmentedControlState({
    items: TYPE_ITEMS,
    pageWidth: width,
    defaultIndex: 0,
    onSetActiveIndex: (index) => setType(TYPE_ITEMS[index].id as EmojiPack['type']),
  })

  const pickFileOrFolder = async () => {
    if (!filePicker?.isAvailable) {
      toast(new Error('Plugin file-picker não instalado. Instale "File Picker" para escolher arquivos/pastas locais.'))
      return
    }
    setBusy(true)
    try {
      const uri = type === 'images'
        ? await filePicker.pickFolder()
        : await filePicker.pickFile(['font/ttf', 'font/otf', 'application/octet-stream'])
      setSource(uri)
    } catch (e) {
      if (e instanceof Error && e.message !== 'User cancelled') toast(e)
    } finally {
      setBusy(false)
    }
  }

  const add = () => {
    setBusy(true)
    const promise = type === 'images'
      ? importImagesPack(name.trim(), source.trim())
      : importFontPack(name.trim(), source.trim())
    promise
      .then(() => {
        setName('')
        setSource('')
      }, toast)
      .finally(() => setBusy(false))
  }

  return (
    <ScrollView>
      <Page>
        <TextInput label="Nome do pack" value={name} onChange={setName} size="md" />
        <SegmentedControl state={typeState} />
        <TextInput
          label={type === 'images' ? 'URL ou pasta de PNGs' : 'URL ou arquivo .ttf/.otf'}
          value={source}
          onChange={setSource}
          placeholder={type === 'images'
            ? 'https://.../emoji-folder/ ou use "Escolher pasta"'
            : 'https://.../emoji.ttf ou use "Escolher arquivo"'}
          size="md"
        />
        {filePicker?.isAvailable && (
          <Button
            text={type === 'images' ? 'Escolher pasta' : 'Escolher arquivo'}
            variant="secondary"
            icon={FolderIcon}
            disabled={busy}
            onPress={pickFileOrFolder}
            style={{ marginTop: 8 }}
          />
        )}
        <Button
          text={`Importar ${type === 'images' ? 'pasta de emojis' : 'fonte de emojis'}`}
          variant="primary"
          disabled={busy || !name.trim() || !source.trim()}
          onPress={add}
          style={{ marginTop: 8 }}
        />
        <TableRowGroup title="Packs importados">
          {!packs.length && <TableRow label="Nenhum pack importado" disabled />}
          {packs.map(([id, p]) => (
            <TableRow
              key={id}
              label={p.name}
              subLabel={p.type === 'images' ? 'Imagens (PNGs)' : 'Fonte'}
              trailing={
                <IconButton
                  icon={TrashIcon}
                  size="sm"
                  variant="destructive"
                  onPress={() => removePack(id).catch(toast)}
                />
              }
            />
          ))}
        </TableRowGroup>
        <Page>
          <TextInput
            label="Info"
            value="PNGs: nomeie como emoji-1f600.png (sem fe0f). Fonte: .ttf/.otf com glifos de emoji. Requer reload do Discord para aplicar."
            isDisabled
            multiline
            size="sm"
          />
        </Page>
        {!filePicker?.isAvailable && (
          <Page>
            <TextInput
              label="Dica"
              value="Instale o plugin 'File Picker' (file-picker) para escolher pastas/arquivos locais pelo seletor do sistema."
              isDisabled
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
  jsonStorage: { load: true, default: { packs: {} } },
  async start(api) {
    storage = api.jsonStorage
    manifest = api.plugin.manifest
    themes = api.themes

    filePicker = (api as typeof api & { filePicker?: FilePickerApi }).filePicker ?? null

    themes.registerGroup(Group, { name: 'Emojis Custom' })

    await installBundledDefaults()
    const { packs } = await storage.get()
    for (const [, p] of Object.entries(packs)) registerPack(p)
  },
  SettingsComponent: Settings,
})
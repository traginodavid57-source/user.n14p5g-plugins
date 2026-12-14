/// <reference types="@valenced/themes-api" />
import { getAssetIdByName } from '@valenced/assets'
import Page from '@valenced/components/Page'
import { ToastActionCreators } from '@valenced/discord/actions'
import { Design } from '@valenced/discord/design'
import { FileModule } from '@valenced/discord/native'
import { rm } from '@valenced/modules/native/fs'
import { pluginStorageDirFor } from '@valenced/plugins/constants'
import { useState } from 'react'
import { ScrollView, useWindowDimensions } from 'react-native'
import type { JsonStorage } from '@valenced/json-storage'
import type { PluginManifest, PluginSettingsComponent } from '@valenced/plugins/types'
import type { ThemesApi } from '@valenced/themes-api/types'
import type { ComponentProps } from 'react'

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
  await storage.set({ packs: rest }, true)
  const pack = cur.packs[id]
  if (pack.type === 'images') {
    await rm(`${pluginStorageDirFor(manifest.id)}/emojis/${id}`)
  } else {
    await rm(`${pluginStorageDirFor(manifest.id)}/emojis/${id}.ttf`)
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

    const { packs } = await storage.get()
    for (const [, p] of Object.entries(packs)) registerPack(p)
  },
  SettingsComponent: Settings,
})
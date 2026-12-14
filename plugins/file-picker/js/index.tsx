/// <reference types="@valenced/plugins/types" />
import type { PluginApi, PluginManifest } from '@valenced/plugins/types'

interface FilePickerApi {
  pickFile: (mimeTypes: string[]) => Promise<string>
  pickFolder: () => Promise<string>
  isAvailable: boolean
}

let manifest: PluginManifest

export default plugin<{ filePicker: FilePickerApi }>({
  async start(api) {
    manifest = api.plugin.manifest

    const invoke = async <T,>(method: string, args: unknown[]): Promise<T> => {
      try {
        return await api.plugin.callMethod(`${manifest.id}.${method}`, args) as T
      } catch {
        throw new Error(`Método ${method} não disponível (plugin file-picker não carregado?)`)
      }
    }

    const filePicker: FilePickerApi = {
      isAvailable: true,
      pickFile: (mimeTypes: string[]) => invoke<string>('pickFile', [mimeTypes]),
      pickFolder: () => invoke<string>('pickFolder', []),
    }

    api.exportApi({ filePicker })
  },
})
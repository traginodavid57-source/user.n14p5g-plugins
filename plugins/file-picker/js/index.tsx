import { callNativeMethod } from '@valenced/modules/native'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'file-picker.pickFile': [[mimeTypes: string[]], string]
    'file-picker.pickFolder': [[], string]
    'file-picker.readFile': [[source: string], string]
  }
}

export default plugin({
  start({ decorate }) {
    decorate(target => {
      ;(target.api as typeof target.api & { filePicker?: FilePickerApi }).filePicker = {
        isAvailable: true,
        pickFile: (mimeTypes: string[] = ['*/*']) =>
          callNativeMethod('file-picker.pickFile', [mimeTypes]),
        pickFolder: () => callNativeMethod('file-picker.pickFolder', []),
        readFile: (source: string) =>
          callNativeMethod('file-picker.readFile', [source]),
      }
    })
  },
})

interface FilePickerApi {
  isAvailable: boolean
  pickFile: (mimeTypes?: string[]) => Promise<string>
  pickFolder: () => Promise<string>
  readFile: (source: string) => Promise<string>
}

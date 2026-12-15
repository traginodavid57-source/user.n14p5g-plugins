import { callNativeMethod } from '@valenced/modules/native'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'file-picker.pickFile': [[mimeTypes: string[]], string]
    'file-picker.pickFolder': [[], string]
    'file-picker.saveFile': [[fileName: string, mimeType: string, contents: string], string]
    'file-picker.readFile': [[source: string], string]
    'file-picker.readText': [[source: string], string]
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
        saveFile: (fileName: string, mimeType: string, contents: string) =>
          callNativeMethod('file-picker.saveFile', [fileName, mimeType, contents]),
        readFile: (source: string) =>
          callNativeMethod('file-picker.readFile', [source]),
        readText: (source: string) =>
          callNativeMethod('file-picker.readText', [source]),
      }
    })
  },
})

interface FilePickerApi {
  isAvailable: boolean
  pickFile: (mimeTypes?: string[]) => Promise<string>
  pickFolder: () => Promise<string>
  saveFile: (fileName: string, mimeType: string, contents: string) => Promise<string>
  readFile: (source: string) => Promise<string>
  readText: (source: string) => Promise<string>
}

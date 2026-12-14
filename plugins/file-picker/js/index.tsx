import { callNativeMethod } from '@valenced/modules/native'

declare module '@valenced/modules/native' {
  interface NativeMethods {
    'file-picker.pickFile': [[mimeTypes: string[]], string]
    'file-picker.pickFolder': [[], string]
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
      }
    })
  },
})

interface FilePickerApi {
  isAvailable: boolean
  pickFile: (mimeTypes?: string[]) => Promise<string>
  pickFolder: () => Promise<string>
}

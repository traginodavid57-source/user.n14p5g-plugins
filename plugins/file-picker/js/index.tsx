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
      ;(target.api as any).filePicker = {
        pickFile: (mimeTypes: string[] = ['*/*']) =>
          callNativeMethod('file-picker.pickFile', [mimeTypes]),
        pickFolder: () => callNativeMethod('file-picker.pickFolder', []),
      }
    })
  },
})

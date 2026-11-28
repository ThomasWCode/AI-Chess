import { contextBridge, ipcRenderer } from 'electron'
import { channels, type Api } from '@shared/ipc'

// The only door between the UI and the main process: one function per Api method.
const api: Api = {
  getAppInfo: () => ipcRenderer.invoke(channels.getAppInfo)
}

// Use `contextBridge` APIs to expose the API to the renderer only if context
// isolation is enabled, otherwise just add it to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.api = api
}

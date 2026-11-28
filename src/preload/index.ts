import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { channels, type Api } from '@shared/ipc'
import type { GameView } from '@shared/types'

/** A call to the main process that waits for its answer. */
function call<K extends Exclude<keyof Api, 'onGameUpdate'>>(name: K): Api[K] {
  return ((...args: unknown[]) => ipcRenderer.invoke(channels[name], ...args)) as Api[K]
}

// The only door between the UI and the main process: one function per Api method.
const api: Api = {
  getAppInfo: call('getAppInfo'),
  getRouteStatus: call('getRouteStatus'),
  listModels: call('listModels'),
  startGame: call('startGame'),
  getGame: call('getGame'),
  listActiveGames: call('listActiveGames'),
  gameAction: call('gameAction'),
  chat: call('chat'),
  listGames: call('listGames'),
  loadGame: call('loadGame'),
  deleteGame: call('deleteGame'),
  savePgn: call('savePgn'),
  importPgn: call('importPgn'),
  analyseGame: call('analyseGame'),
  onGameUpdate: (listener) => {
    const handler = (_event: IpcRendererEvent, view: GameView): void => listener(view)
    ipcRenderer.on(channels.onGameUpdate, handler)
    return () => ipcRenderer.removeListener(channels.onGameUpdate, handler)
  }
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

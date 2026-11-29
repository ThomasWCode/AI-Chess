import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { channels, type Api, type ApiEvent } from '@shared/ipc'
import type { SeriesState } from '@shared/series'
import type { GameView, ThinkingText } from '@shared/types'

/** A call to the main process that waits for its answer. */
function call<K extends Exclude<keyof Api, ApiEvent>>(name: K): Api[K] {
  return ((...args: unknown[]) => ipcRenderer.invoke(channels[name], ...args)) as Api[K]
}

// The only door between the UI and the main process: one function per Api method.
const api: Api = {
  getAppInfo: call('getAppInfo'),
  getRouteStatus: call('getRouteStatus'),
  getSettings: call('getSettings'),
  saveSettings: call('saveSettings'),
  openDataFolder: call('openDataFolder'),
  listModels: call('listModels'),
  startGame: call('startGame'),
  unpricedModels: call('unpricedModels'),
  getGame: call('getGame'),
  listActiveGames: call('listActiveGames'),
  gameAction: call('gameAction'),
  chat: call('chat'),
  recall: call('recall'),
  getTranscript: call('getTranscript'),
  getThinking: call('getThinking'),
  lineFens: call('lineFens'),
  copyText: call('copyText'),
  saveText: call('saveText'),
  listGames: call('listGames'),
  loadGame: call('loadGame'),
  deleteGame: call('deleteGame'),
  savePgn: call('savePgn'),
  importPgn: call('importPgn'),
  analyseGame: call('analyseGame'),
  getStats: call('getStats'),
  getRatingChange: call('getRatingChange'),
  listSeries: call('listSeries'),
  estimateSeries: call('estimateSeries'),
  startSeries: call('startSeries'),
  seriesAction: call('seriesAction'),
  onGameUpdate: (listener) => {
    const handler = (_event: IpcRendererEvent, view: GameView): void => listener(view)
    ipcRenderer.on(channels.onGameUpdate, handler)
    return () => ipcRenderer.removeListener(channels.onGameUpdate, handler)
  },
  onThinking: (listener) => {
    const handler = (_event: IpcRendererEvent, piece: ThinkingText): void => listener(piece)
    ipcRenderer.on(channels.onThinking, handler)
    return () => ipcRenderer.removeListener(channels.onThinking, handler)
  },
  onSeriesUpdate: (listener) => {
    const handler = (_event: IpcRendererEvent, state: SeriesState): void => listener(state)
    ipcRenderer.on(channels.onSeriesUpdate, handler)
    return () => ipcRenderer.removeListener(channels.onSeriesUpdate, handler)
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

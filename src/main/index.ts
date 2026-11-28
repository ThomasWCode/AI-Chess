import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { channels, type Api, type AppInfo } from '@shared/ipc'
import type { GameView } from '@shared/types'
import { GameManager } from './games'
import { resolveDataDir } from './paths'
import { hasKey } from './players/api/keys'
import { Catalog } from './players/catalog'
import { Store } from './store/store'

function createWindow(): BrowserWindow {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // A window kept off the screen would otherwise have its animations frozen.
      backgroundThrottling: !process.env['AI_CHESS_HIDDEN']
    }
  })

  mainWindow.on('ready-to-show', () => {
    // Scripts that drive the app (screenshots, end-to-end checks) keep the window off the screen.
    if (!process.env['AI_CHESS_HIDDEN']) mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return mainWindow
}

/** The main process's half of every Api method except the event. */
type Handlers = { [K in Exclude<keyof Api, 'onGameUpdate'>]: Api[K] }

function registerIpc(handlers: Handlers): void {
  for (const name of Object.keys(handlers) as (keyof Handlers)[]) {
    const handler = handlers[name] as (...args: unknown[]) => unknown
    ipcMain.handle(channels[name], (_event, ...args: unknown[]) => handler(...args))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.thomaswcode.aichess')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  const dataDir = resolveDataDir({
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    userData: app.getPath('userData'),
    override: process.env['AI_CHESS_DATA_DIR']
  })
  const store = new Store(dataDir)
  store.syncWithFiles()
  store.closeAbandoned()

  const sessionsDir = join(dataDir, 'sessions')
  const catalog = new Catalog({ cwd: dataDir })
  const send = (view: GameView): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(channels.onGameUpdate, view)
    }
  }
  const games = new GameManager({
    store,
    playerDeps: (config) => ({ sessionsDir, commentary: config.commentary }),
    onUpdate: send
  })

  registerIpc({
    getAppInfo: async (): Promise<AppInfo> => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      dataDir
    }),
    getRouteStatus: async () => ({
      anthropicKey: hasKey('anthropic'),
      openaiKey: hasKey('openai'),
      engine: false
    }),
    listModels: (route, refresh) => catalog.models(route, refresh),
    startGame: async (config) => games.start(config),
    getGame: async (id) => games.view(id),
    listActiveGames: async () => games.active(),
    gameAction: async (id, action) => games.act(id, action),
    chat: (id, color, message, mode) => games.chat(id, color, message, mode),
    listGames: async () => store.listGames(),
    loadGame: async (id) => store.loadGame(id),
    deleteGame: async (id) => {
      if (games.runner(id)) games.runner(id)!.abort()
      store.deleteGame(id)
      return { ok: true }
    }
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('before-quit', () => {
    games.abortAll()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

import { app, clipboard, dialog, shell, BrowserWindow, ipcMain, Notification } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { channels, type Api, type ApiEvent, type AppInfo } from '@shared/ipc'
import { isPaidSeat, type SeriesState } from '@shared/series'
import {
  cleanSettings,
  effectivePrices,
  reanalysisMs,
  type AppSettings,
  type SettingsView
} from '@shared/settings'
import { computeStats, ratingChange } from '@shared/stats'
import type { GameView } from '@shared/types'
import { Attention, seriesProgress } from './attention'
import { GameManager } from './games'
import { toPgn } from './core/pgn'
import { playLine } from './core/rules'
import { importGames, reanalyse } from './library'
import { resolveDataDir } from './paths'
import { hasKey } from './players/api/keys'
import { DEFAULT_PRICES, priceFor } from './players/api/pricing'
import { Catalog } from './players/catalog'
import { ProviderError } from './players/types'
import { EngineService, locateEngine } from './engine/service'
import { Watch } from './engine/watch'
import { SeriesManager } from './series/manager'
import { Store } from './store/store'
import { ThinkingFeed } from './thinkingFeed'

function createWindow(): BrowserWindow {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // A chime has to be heard by an admin who has not touched the window yet.
      autoplayPolicy: 'no-user-gesture-required',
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
type Handlers = { [K in Exclude<keyof Api, ApiEvent>]: Api[K] }

function registerIpc(handlers: Handlers): void {
  for (const name of Object.keys(handlers) as (keyof Handlers)[]) {
    const handler = handlers[name] as (...args: unknown[]) => unknown
    ipcMain.handle(channels[name], (_event, ...args: unknown[]) => handler(...args))
  }
}

// An end-to-end run keeps everything it remembers (the forms' last choices among it) in its
// own throwaway folder, so it starts clean each time and never touches the real app's settings.
if (process.env['AI_CHESS_E2E'] === '1' && process.env['AI_CHESS_DATA_DIR']) {
  app.setPath('userData', join(process.env['AI_CHESS_DATA_DIR'], 'profile'))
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

  // Read once, and replaced whenever Settings is saved: everything below asks for it afresh.
  let settings: AppSettings = cleanSettings(store.getSetting<Partial<AppSettings>>('app', {}))
  const settingsView = (): SettingsView => ({ settings, defaultPrices: DEFAULT_PRICES })
  const commands = (): { claude?: string; codex?: string } => ({
    claude: settings.claudeCommand,
    codex: settings.codexCommand
  })

  const sessionsDir = join(dataDir, 'sessions')
  const catalog = new Catalog({ cwd: dataDir, commands })
  const toWindows = (channel: string, payload: unknown): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(channel, payload)
    }
  }
  const send = (view: GameView): void => toWindows(channels.onGameUpdate, view)
  // A script driving the app must not flash, ring or show anything on the person's screen.
  const quiet = Boolean(process.env['AI_CHESS_HIDDEN']) || process.env['AI_CHESS_E2E'] === '1'
  const windows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
  const attention = new Attention({
    inFront: () => quiet || windows().some((window) => window.isFocused()),
    flash: (on) => windows().forEach((window) => window.flashFrame(on)),
    title: (text) => windows().forEach((window) => window.setTitle(text)),
    notices: () => settings.notices,
    notify: (want) => {
      if (!Notification.isSupported()) return
      // The app's own sounds are a setting of their own, so the notice makes none.
      const notice = new Notification({
        title: `AI Chess: ${want.title}`,
        body: want.body,
        silent: true
      })
      notice.on('click', () => {
        const [window] = windows()
        if (window?.isMinimized()) window.restore()
        window?.focus()
      })
      notice.show()
    }
  })
  app.on('browser-window-focus', () => attention.seen())
  const engines = new EngineService(
    locateEngine(
      // Installed, the engine is beside the app's archive, never inside it: a program in
      // there can be seen but not run. From source it is in the repository's own folder.
      [app.isPackaged ? join(process.resourcesPath, 'engines') : join(app.getAppPath(), 'engines')],
      process.env['AI_CHESS_ENGINE']
    )
  )
  engines.analyst?.setMovetime(settings.analysisMs)
  const feed = new ThinkingFeed({ send: (piece) => toWindows(channels.onThinking, piece) })
  const games: GameManager = new GameManager({
    store,
    playerDeps: (config) => ({
      sessionsDir,
      commentary: config.commentary,
      commands: commands(),
      prices: effectivePrices(settings.prices, DEFAULT_PRICES),
      engine: (seat) => {
        const player = engines.player(seat)
        if (!player) throw new ProviderError('No chess engine is installed.')
        return player
      }
    }),
    onUpdate: send,
    onFinished: (game, seriesId) => series.gameFinished(game, seriesId),
    onSpentAfterEnd: (game, seriesId) => series.gameCostChanged(game, seriesId),
    onChange: (game, seriesId) => {
      watch?.update(game, seriesId !== undefined)
      attention.game(game, seriesId !== undefined)
      feed.waitingOn(game.id, game.thinking?.since)
    },
    onThinking: (piece) => feed.add(piece),
    onRemoved: (id) => {
      watch?.gone(id)
      feed.waitingOn(id, undefined)
    },
    judging: (id) => watch?.behind(id) ?? 0
  })
  const watch: Watch | null =
    engines.analyst &&
    new Watch({
      analyst: engines.analyst,
      game: (id) => games.runner(id)?.snapshot(),
      setEval: (id, ply, verdict) => games.runner(id)?.setEval(ply, verdict),
      save: (id) => games.resave(id),
      changed: (id) => games.refresh(id),
      longMs: () => settings.longLookSeconds * 1000
    })

  const series: SeriesManager = new SeriesManager({
    load: () => store.listSeries(),
    save: (state) => store.saveSeries(state),
    remove: (id) => store.deleteSeries(id),
    costHistory: () => store.costHistory(),
    gameCost: (id) => {
      const stored = store.loadGame(id)
      return stored ? stored.game.white.costUsd + stored.game.black.costUsd : undefined
    },
    startGame: (config, seriesId) => games.start(config, seriesId),
    abortGame: (id) => games.runner(id)?.abort(),
    onUpdate: (state: SeriesState) => {
      toWindows(channels.onSeriesUpdate, state)
      attention.seriesChanged(state)
      const progress = seriesProgress(series.list())
      if (!quiet) windows().forEach((window) => window.setProgressBar(progress))
    }
  })

  registerIpc({
    getAppInfo: async (): Promise<AppInfo> => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      dataDir,
      quiet
    }),
    getRouteStatus: async () => ({
      anthropicKey: hasKey('anthropic'),
      openaiKey: hasKey('openai'),
      engine: await engines.status()
    }),
    getSettings: async () => settingsView(),
    saveSettings: async (next) => {
      settings = cleanSettings(next)
      store.setSetting('app', settings)
      engines.analyst?.setMovetime(settings.analysisMs)
      return settingsView()
    },
    openDataFolder: async () => {
      await shell.openPath(dataDir)
    },
    listModels: (route, refresh) => catalog.models(route, refresh),
    startGame: async (config) => games.start(config),
    unpricedModels: async (seats) => {
      const prices = effectivePrices(settings.prices, DEFAULT_PRICES)
      const models = seats.filter(isPaidSeat).map((seat) => seat.model ?? '')
      return [...new Set(models)].filter((model) => model && !priceFor(model, prices))
    },
    getGame: async (id) => games.view(id),
    listActiveGames: async () => games.active(),
    gameAction: async (id, action) => games.act(id, action),
    chat: (id, color, message, mode) => games.chat(id, color, message, mode),
    recall: (id, color) => games.recall(id, color),
    getTranscript: async (id) => games.transcript(id),
    getThinking: async (id) => feed.so(id),
    lineFens: async (fen, sans) => {
      try {
        return playLine(fen, sans).map((move) => move.fenAfter)
      } catch {
        return []
      }
    },
    copyText: async (text) => {
      // A script driving the app must not write over what the person has copied.
      if (!process.env['AI_CHESS_HIDDEN'] && process.env['AI_CHESS_E2E'] !== '1') {
        clipboard.writeText(text)
      }
    },
    saveText: async (name, text) => {
      const chosen = await dialog.showSaveDialog({
        title: 'Save as text',
        defaultPath: `${name.replace(/[^A-Za-z0-9_ .()-]+/g, '-')}.txt`,
        filters: [{ name: 'Text', extensions: ['txt'] }]
      })
      if (chosen.canceled || !chosen.filePath) return { ok: true, value: false }
      try {
        writeFileSync(chosen.filePath, text, 'utf8')
        return { ok: true, value: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    listGames: async () => store.listGames(),
    loadGame: async (id) => store.loadGame(id),
    deleteGame: async (id) => {
      games.remove(id)
      return { ok: true }
    },
    getStats: async () => computeStats(store.allGames()),
    getRatingChange: async (id) => {
      // A game that has only just ended may not be in its file yet.
      const live = games.runner(id)?.snapshot()
      const kept = store.allGames().filter((game) => game.id !== id || !live)
      return ratingChange(live ? [...kept, live] : kept, id)
    },
    listSeries: async () => series.list(),
    estimateSeries: async (config) => series.estimate(config),
    startSeries: async (config) => series.start(config),
    seriesAction: async (id, action, budgetUsd) => {
      switch (action) {
        case 'pause':
          return series.pause(id)
        case 'resume':
          return series.resume(id, budgetUsd)
        case 'stop':
          return series.stop(id)
        case 'delete':
          return series.remove(id)
      }
    },
    savePgn: async (id) => {
      const view = games.view(id)
      if (!view) return { ok: false, error: 'That game is not in the library.' }
      const name = `${view.game.white.label} vs ${view.game.black.label}`.replace(
        /[^A-Za-z0-9_ .()-]+/g,
        '-'
      )
      const chosen = await dialog.showSaveDialog({
        title: 'Save the game as PGN',
        defaultPath: `${name}.pgn`,
        filters: [{ name: 'PGN', extensions: ['pgn'] }]
      })
      if (chosen.canceled || !chosen.filePath) return { ok: true, value: false }
      try {
        writeFileSync(chosen.filePath, toPgn(view.game), 'utf8')
        return { ok: true, value: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    importPgn: async () => {
      const chosen = await dialog.showOpenDialog({
        title: 'Bring in games from a PGN file',
        properties: ['openFile'],
        filters: [{ name: 'PGN', extensions: ['pgn'] }]
      })
      if (chosen.canceled || !chosen.filePaths.length) return { ok: true, value: 0 }
      try {
        return { ok: true, value: importGames(store, readFileSync(chosen.filePaths[0], 'utf8')) }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    analyseGame: async (id) => {
      if (!engines.analyst) return { ok: false, error: 'No chess engine is installed.' }
      // Longer than the look each move gets while a game is being played.
      return reanalyse({ games, store, judge: engines.analyst, send }, id, {
        movetimeMs: reanalysisMs(settings.analysisMs)
      })
    }
  })

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('before-quit', () => {
    watch?.close()
    games.abortAll()
    engines.quit()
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

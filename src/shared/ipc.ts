// The contract between the main process and the UI. Both sides import these types,
// so a call and its answer cannot drift apart.

export interface AppInfo {
  version: string
  electron: string
  node: string
  /** Where games and the database are kept. */
  dataDir: string
}

/** What the UI can ask the main process to do. */
export interface Api {
  getAppInfo(): Promise<AppInfo>
}

/** One channel name per Api method. */
export const channels = {
  getAppInfo: 'app:info'
} as const satisfies Record<keyof Api, string>

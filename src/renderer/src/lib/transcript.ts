import type { TranscriptEntry } from '@shared/types'

/** What a line of a transcript is, in words. */
export function entryTitle(entry: TranscriptEntry, name: string): string {
  switch (entry.kind) {
    case 'system':
      return 'Its instructions'
    case 'turn':
      return 'Sent by the app'
    case 'retry':
      return 'Sent by the app, asking again'
    case 'reply':
      return `${name} replied`
    case 'side-chat':
      return entry.from === 'admin' ? 'You, aside' : `${name}, aside`
    case 'game-chat':
      return entry.from === 'admin' ? 'You, in the game' : `${name}, in the game`
    default:
      // A kind from a later version.
      return entry.kind
  }
}

/** The lines of a transcript as plain text. */
export function transcriptText(entries: TranscriptEntry[], name: string): string {
  return entries.map((entry) => `${entryTitle(entry, name)}:\n${entry.text}`).join('\n\n')
}

import { useRef } from 'react'

export type SideTab = 'result' | 'moves' | 'thinking' | 'chat'

const NAMES: Record<SideTab, string> = {
  result: 'Result',
  moves: 'Moves',
  thinking: 'Thinking',
  chat: 'Chat'
}

/** The tabs beside the board, and whatever the chosen one holds. */
export function SidePanel(props: {
  tabs: SideTab[]
  chosen: SideTab
  onChoose: (tab: SideTab) => void
  children: React.ReactNode
}): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const { tabs, chosen } = props

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? tabs.length - 1
          : by === undefined
            ? -1
            : (tabs.indexOf(chosen) + by + tabs.length) % tabs.length
    if (to < 0) return
    // On the tabs these keys move between them, and not through the game.
    event.preventDefault()
    event.stopPropagation()
    props.onChoose(tabs[to])
    list.current?.querySelectorAll('button')[to]?.focus()
  }

  return (
    <div className="side-panel">
      <div
        className="side-tabs"
        role="tablist"
        aria-label="Beside the board"
        ref={list}
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => (
          <button
            key={tab}
            role="tab"
            id={`tab-${tab}`}
            aria-selected={tab === chosen}
            aria-controls="side-tab-panel"
            tabIndex={tab === chosen ? 0 : -1}
            onClick={() => props.onChoose(tab)}
          >
            {NAMES[tab]}
          </button>
        ))}
      </div>
      <div
        className="side-tab-panel"
        id="side-tab-panel"
        role="tabpanel"
        aria-labelledby={`tab-${chosen}`}
      >
        {props.children}
      </div>
    </div>
  )
}

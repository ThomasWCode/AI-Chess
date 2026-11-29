import { useEffect, useRef, useState } from 'react'

export interface MenuItem {
  label: string
  title?: string
  danger?: boolean
  onChoose: () => void
}

/** A button that opens a menu above it. The arrow keys move through it and Escape closes it. */
export function Menu(props: { label: string; items: MenuItem[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const items = (): HTMLButtonElement[] => [
    ...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
  ]
  const close = (): void => {
    setOpen(false)
    button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    list.current?.querySelector('button')?.focus()
    const onPointer = (event: PointerEvent): void => {
      if (!host.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    return () => window.removeEventListener('pointerdown', onPointer)
  }, [open])

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (!open) return
    // The game's own keys are not for while a menu is open.
    event.stopPropagation()
    const all = items()
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    const go = (to: number): void => {
      event.preventDefault()
      all[(to + all.length) % all.length]?.focus()
    }
    if (event.key === 'Escape') close()
    else if (event.key === 'ArrowDown') go(at + 1)
    else if (event.key === 'ArrowUp') go(at - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(all.length - 1)
    else if (event.key === 'Tab') setOpen(false)
  }

  return (
    <div className="menu" ref={host} onKeyDown={onKeyDown}>
      <button
        ref={button}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {props.label}
      </button>
      {open && (
        <div className="menu-list" role="menu" aria-label={props.label} ref={list}>
          {props.items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              tabIndex={-1}
              className={item.danger ? 'danger' : undefined}
              title={item.title}
              onClick={() => {
                close()
                item.onChoose()
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

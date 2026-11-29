import { useEffect, useRef } from 'react'

const KEYS: [string, string][] = [
  ['← →', 'One move back or forward'],
  ['Home, End', 'The start, the latest move'],
  ['Space', 'Pause or resume, unless a button has the focus: then it presses that'],
  ['N', 'Play one move, while paused or in step mode'],
  ['E', 'Show or hide the engine’s view'],
  ['F', 'Turn the board round'],
  ['Escape', 'Back to the live position'],
  ['?', 'This list']
]

/** The keys a game answers to. */
export function KeysDialog(props: { onClose: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog ref={dialog} className="keys" aria-labelledby="keys-title" onClose={props.onClose}>
      <h2 id="keys-title">Keys</h2>
      <dl>
        {KEYS.map(([key, does]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{does}</dd>
          </div>
        ))}
      </dl>
      <form method="dialog">
        <button className="primary">Close</button>
      </form>
    </dialog>
  )
}

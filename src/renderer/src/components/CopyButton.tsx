import { useEffect, useState } from 'react'

/** Copies some text, and says for a moment that it has. */
export function CopyButton(props: { label: string; text: () => string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      onClick={async () => {
        await window.api.copyText(props.text())
        setCopied(true)
      }}
    >
      <span role="status">{copied ? 'Copied' : props.label}</span>
    </button>
  )
}

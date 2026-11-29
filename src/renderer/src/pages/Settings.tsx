import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/ipc'
import type { AppSettings, PriceRow, SettingsView } from '@shared/settings'
import type { RouteStatus } from '@shared/types'

function found(yes: boolean): string {
  return yes ? 'Found' : 'Not found'
}

export function Settings(props: { onSaved: (settings: AppSettings) => void }): React.JSX.Element {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [routes, setRoutes] = useState<RouteStatus | null>(null)
  const [view, setView] = useState<SettingsView | null>(null)
  const [draft, setDraft] = useState<AppSettings | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    window.api.getAppInfo().then(setInfo)
    window.api.getRouteStatus().then(setRoutes)
    window.api.getSettings().then((loaded) => {
      setView(loaded)
      setDraft(loaded.settings)
    })
  }, [])

  if (!info || !view || !draft) return <p className="empty">Reading the settings.</p>

  const set = (patch: Partial<AppSettings>): void => {
    setDraft({ ...draft, ...patch })
    setSaved(false)
  }
  const setPrice = (index: number, row: PriceRow): void =>
    set({ prices: draft.prices.map((r, i) => (i === index ? row : r)) })
  const number = (text: string): number => Math.max(0, Number(text) || 0)

  const save = async (): Promise<void> => {
    const stored = await window.api.saveSettings(draft)
    setView(stored)
    setDraft(stored.settings)
    props.onSaved(stored.settings)
    setSaved(true)
  }

  return (
    <form
      className="setup settings"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset className="setup-rules">
        <legend>This computer</legend>
        <dl className="facts">
          <dt>Version</dt>
          <dd>{info.version}</dd>
          <dt>Games are kept in</dt>
          <dd>
            {info.dataDir}{' '}
            <button type="button" className="link" onClick={() => window.api.openDataFolder()}>
              Open the folder
            </button>
          </dd>
          <dt>Chess engine</dt>
          <dd>
            {routes
              ? routes.engine.found
                ? `${routes.engine.name}, playable from ${routes.engine.eloMin} to ${routes.engine.eloMax} or at full strength`
                : (routes.engine.note ?? 'Not found')
              : 'Looking for it'}
          </dd>
          <dt>Anthropic API key</dt>
          <dd>{routes ? found(routes.anthropicKey) : ''}</dd>
          <dt>OpenAI API key</dt>
          <dd>{routes ? found(routes.openaiKey) : ''}</dd>
          <dt>Built on</dt>
          <dd>
            Electron {info.electron}, Node {info.node}
          </dd>
        </dl>
        <small>
          The keys are read from the user variables AI_Chess_Claude_API_Key and
          AI_Chess_Codex_API_Key. They are never shown, stored or logged.
        </small>
      </fieldset>

      <fieldset className="setup-rules">
        <legend>The command-line programs</legend>
        <label className="field">
          <span>Path to the claude program</span>
          <input
            value={draft.claudeCommand}
            placeholder="Leave empty to find it by name"
            spellCheck={false}
            onChange={(e) => set({ claudeCommand: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Path to the codex program</span>
          <input
            value={draft.codexCommand}
            placeholder="Leave empty to find it by name"
            spellCheck={false}
            onChange={(e) => set({ codexCommand: e.target.value })}
          />
        </label>
        <small>Only needed when a program is installed somewhere the app does not find it.</small>
      </fieldset>

      <fieldset className="setup-rules">
        <legend>The engine&apos;s view</legend>
        <label className="choice">
          <span>
            Look at each position for{' '}
            <input
              type="number"
              className="inline-number"
              min={50}
              max={60000}
              step={50}
              value={draft.analysisMs}
              aria-label="Milliseconds the engine looks at each position"
              onChange={(e) => set({ analysisMs: number(e.target.value) })}
            />{' '}
            milliseconds while a game is played
            <small>
              Longer is surer and slower. &ldquo;Analyse again&rdquo; in the library takes three
              times as long, and never less than 1.2 seconds.
            </small>
          </span>
        </label>
        <label className="choice">
          <span>
            Keep looking while a move is being thought about, for up to{' '}
            <input
              type="number"
              className="inline-number"
              min={0}
              max={600}
              value={draft.longLookSeconds}
              aria-label="Seconds the engine keeps looking at the position on the board"
              onChange={(e) => set({ longLookSeconds: number(e.target.value) })}
            />{' '}
            seconds
            <small>
              The bar sharpens while there is time. It uses two processor threads for as long as it
              looks, which matters on battery: 0 switches it off. A series is never looked at this
              way.
            </small>
          </span>
        </label>
      </fieldset>

      <fieldset className="setup-rules">
        <legend>Being told</legend>
        <label className="field">
          <span>Sounds</span>
          <select
            value={draft.sounds}
            onChange={(e) => set({ sounds: e.target.value as AppSettings['sounds'] })}
          >
            <option value="off">None</option>
            <option value="wants">Only when a game needs you, and when it ends</option>
            <option value="all">Every move too</option>
          </select>
        </label>
        <label className="choice">
          <input
            type="checkbox"
            checked={draft.notices}
            onChange={(e) => set({ notices: e.target.checked })}
          />
          <span>
            Show a notice when a game needs you and the window is not in front
            <small>
              The taskbar button flashes and the window&apos;s title says so either way.
            </small>
          </span>
        </label>
      </fieldset>

      <fieldset className="setup-rules">
        <legend>Prices, in dollars for a million tokens</legend>
        <p className="settings-note">
          Used to work out what each API call cost. Providers change their prices, so check these
          against their pricing pages. A row of your own replaces a built-in one for the same model,
          and a model with no price is shown as unpriced.
        </p>
        <table className="library-table settings-prices">
          <thead>
            <tr>
              <th scope="col">Model id, or the start of one</th>
              <th scope="col" className="number">
                Input
              </th>
              <th scope="col" className="number">
                Output
              </th>
              <th scope="col" className="number">
                Cached input
              </th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {draft.prices.map((row, index) => (
              <tr key={index} data-inert>
                <td>
                  <input
                    value={row.model}
                    spellCheck={false}
                    aria-label="Model id"
                    onChange={(e) => setPrice(index, { ...row, model: e.target.value })}
                  />
                </td>
                <td className="number">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={row.price.input}
                    aria-label="Input price"
                    onChange={(e) =>
                      setPrice(index, {
                        ...row,
                        price: { ...row.price, input: number(e.target.value) }
                      })
                    }
                  />
                </td>
                <td className="number">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={row.price.output}
                    aria-label="Output price"
                    onChange={(e) =>
                      setPrice(index, {
                        ...row,
                        price: { ...row.price, output: number(e.target.value) }
                      })
                    }
                  />
                </td>
                <td className="number">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={row.price.cachedInput ?? ''}
                    placeholder="A tenth of input"
                    aria-label="Cached input price"
                    onChange={(e) =>
                      setPrice(index, {
                        ...row,
                        price: {
                          ...row.price,
                          cachedInput: e.target.value === '' ? undefined : number(e.target.value)
                        }
                      })
                    }
                  />
                </td>
                <td>
                  <button
                    type="button"
                    onClick={() => set({ prices: draft.prices.filter((_, i) => i !== index) })}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {view.defaultPrices
              .filter((row) => !draft.prices.some((mine) => mine.model === row.model))
              .map((row) => (
                <tr key={row.model} data-inert className="settings-builtin">
                  <td>{row.model}</td>
                  <td className="number">{row.price.input}</td>
                  <td className="number">{row.price.output}</td>
                  <td className="number">{row.price.cachedInput ?? ''}</td>
                  <td>
                    <button
                      type="button"
                      title="Make a row of your own from this one"
                      onClick={() =>
                        set({ prices: [...draft.prices, { ...row, price: { ...row.price } }] })
                      }
                    >
                      Change
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        <div>
          <button
            type="button"
            onClick={() =>
              set({ prices: [...draft.prices, { model: '', price: { input: 0, output: 0 } }] })
            }
          >
            Add a price
          </button>
        </div>
      </fieldset>

      <div className="setup-go">
        <button type="submit" className="primary">
          Save settings
        </button>
        {saved && <span role="status">Saved. They apply from the next game.</span>}
      </div>
    </form>
  )
}

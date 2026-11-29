import '@fontsource-variable/archivo/wdth.css'
import 'chessground/assets/chessground.base.css'
import 'chessground/assets/chessground.cburnett.css'
import './assets/tokens.css'
import './assets/shell.css'
import './assets/controls.css'
import './assets/game.css'
import './assets/library.css'
import './assets/series.css'
import './assets/rankings.css'
import './assets/side.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

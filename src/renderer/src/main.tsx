import '@fontsource-variable/archivo/wdth.css'
import './assets/tokens.css'
import './assets/shell.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

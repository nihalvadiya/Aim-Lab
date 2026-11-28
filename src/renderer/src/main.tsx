import { createRoot } from 'react-dom/client'
import App from './App'
// B10.2 typography: fonts bundled offline via @fontsource (no CDN fetch, no
// new runtime dependency on a network connection). Barlow Condensed 600/700
// for headings and big numerals, IBM Plex Sans 400/500 for body/UI,
// JetBrains Mono 400/500 for data and codes.
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import './tokens.css'

const container = document.getElementById('root')
if (!container) throw new Error('root element missing')

createRoot(container).render(<App />)

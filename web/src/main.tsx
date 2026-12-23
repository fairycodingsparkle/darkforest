import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-serif/latin-400-italic.css'
import '@fontsource/ibm-plex-serif/latin-400.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BASE } from './api'
import { GamePage } from './GamePage'
import { useRoute } from './hooks'
import { Lobby } from './Lobby'
import './styles.css'

function App() {
  const route = useRoute(), [, id, watch] = /^game\/([^/?]+)(?:\?watch=([\w-]+))?/.exec(route) ?? []
  return <><nav><a href="#/">Dark Forest</a><a href={`${BASE}/rules.md`} target="_blank" rel="noreferrer">Rules</a></nav>{id ? <GamePage key={id} id={id} watch={watch} /> : <Lobby />}</>
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

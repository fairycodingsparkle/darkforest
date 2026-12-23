import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-serif/latin-400-italic.css'
import '@fontsource/ibm-plex-serif/latin-400.css'
import { lazy, Suspense, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Archive } from './Archive'
import { exhibition } from './archive'
import { BASE } from './api'
import { GamePage } from './GamePage'
import { useRoute } from './hooks'
import { Lobby } from './Lobby'
import './styles.css'

const wasm = Object.values(import.meta.glob<string>('./generated/*.wasm', { eager: true, query: '?url', import: 'default' }))[0]
const Practice = lazy(() => import('./Practice'))

function App() {
  const route = useRoute(), [, id, watch] = /^game\/([^/?]+)(?:\?watch=([\w-]+))?/.exec(route) ?? []
  const home = exhibition ? <Archive series={Number(/^series\/(\d+)$/.exec(route)?.[1] ?? 0)} /> : <Lobby />
  return <><nav><a href="#/">Dark Forest</a>
    {wasm && <a href="#/practice">Practice</a>}
    {exhibition ? <a href="#/">Replay library</a> : <a href={`${BASE}/rules.md`} target="_blank" rel="noreferrer">Rules</a>}
    <a href="https://github.com/fairycodingsparkle/darkforest" target="_blank" rel="noreferrer">Project</a>
  </nav>{route.split('?')[0] === 'practice' && wasm ?
    <Suspense fallback={<main className="page">Loading practice…</main>}><Practice key={route} url={wasm} /></Suspense> : id ? <GamePage key={route} id={id} watch={exhibition ? undefined : watch} /> : home}</>
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-serif/latin-400-italic.css'
import '@fontsource/ibm-plex-serif/latin-400.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type PublicGame } from '../../web/src/api'
import { useRoute } from '../../web/src/hooks'
import { Watch } from '../../web/src/Watch'
import '../../web/src/styles.css'

function Directory() {
  const [aliases, setAliases] = useState<string[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    fetch('/matches').then(response => {
      if (!response.ok) throw Error()
      return response.json()
    }).then(setAliases).catch(() => setError(true))
  }, [])
  return <main className="page">
    <h1>Public matches</h1>
    <p className="quiet">Watch live or replay a finished match.</p>
    {error ? <p>Directory unavailable.</p> : !aliases ? <p>Loading…</p> : !aliases.length ? <p>No public matches yet.</p> :
      aliases.map(id => <a key={id} href={'#/game/' + id}>{id.replaceAll('-', ' ')} ↗</a>)}
  </main>
}

function Match({ id }: { id: string }) {
  const [game, setGame] = useState<PublicGame>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true, timer = 0
    const poll = async () => {
      try {
        const next = await api.game(id)
        if (!active) return
        setGame(next)
        if (next.status === 'active') timer = window.setTimeout(poll, 3000)
      } catch { if (active) setFailed(true) }
    }
    poll()
    return () => { active = false; clearTimeout(timer) }
  }, [id])
  if (failed) return <main className="page">This match is unavailable. <a href="#/">Return to public matches</a></main>
  if (!game) return <main className="page">Opening match…</main>
  return <Watch game={game} title={<div className="title"><h1>{game.name}</h1>
    <p>{game.outcome ? game.civilizations![game.outcome.winner].name + ' wins' : 'Live · Turn ' + game.turn + ' of ' + game.turns}</p>
  </div>} />
}

function App() {
  const route = useRoute(), id = /^game\/([a-z][a-z0-9-]{0,31})(?:\?|$)/.exec(route)?.[1]
  return <><nav><a href="#/">Dark Forest · Public matches</a></nav>
    {id ? <Match key={route} id={id} /> : <Directory />}</>
}

createRoot(document.getElementById('root')!).render(<App />)

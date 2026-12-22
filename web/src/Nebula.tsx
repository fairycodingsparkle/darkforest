import a from './skies/3.webp'
import b from './skies/7.webp'
import c from './skies/8.webp'
import d from './skies/11.webp'
import e from './skies/14.webp'
import f from './skies/15.webp'

const SKIES = [a, b, c, d, e, f]

/** A simulated nebula behind a page heading. It says nothing about the match, so keep it off the map, where glow means heat. */
export function Nebula({ match = '' }: { match?: string }) {
  // Pick by the public match ID. Never use the seed, which gives the whole galaxy away.
  const n = [...match].reduce((h, x) => (h * 31 + x.charCodeAt(0)) >>> 0, 0) % SKIES.length
  return <div className="nebula" aria-hidden="true" style={{ backgroundImage: `url(${SKIES[n]})` }} />
}

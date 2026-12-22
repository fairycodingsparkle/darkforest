import { expect, test } from 'vitest'
import type { TurnRecord, View } from './api'
import { along, effects, flights } from './motion'
import { planetsOf } from './planets'
import { sunOf } from './stars'

const PLACES: Record<string, { x: number; y: number }> = { A: { x: 0, y: 0 }, B: { x: 3, y: 0 }, C: { x: 3, y: 1 } }
const record = (turn: number, craft: object[], worlds: Record<string, number>) => ({ turn, craft, worlds: Object.fromEntries(Object.entries(worlds).map(([s, owner]) => [s, { owner }])) }) as unknown as TurnRecord
const ship = { id: 'c1', cargo: 'settlers', owner: 0, launched: 1, arrives: 3, route: ['A', 'B', 'C'] }

test('a craft moves along its whole route by distance', () => {
  const path = [PLACES.A, PLACES.B, PLACES.C]
  expect(along(path, 0.75)).toMatchObject({ x: 3, y: 0 })
  expect(along(path, 2)).toMatchObject({ x: 3, y: 1, heading: 90 })
})

test('a craft leaves from its star, picks up where it was, and comes down where it was going', () => {
  const t0 = record(0, [], { A: 0 }), t1 = record(1, [ship], { A: 0 }), t2 = record(2, [ship], { A: 0 }), t3 = record(3, [], { A: 0, C: 0 })
  const go = (now: TurnRecord, before: TurnRecord) => flights(now, before, s => PLACES[s], String)[0]
  expect(go(t1, t0).from).toMatchObject(PLACES.A)
  expect(go(t2, t1).from).toEqual(go(t1, t0).to)
  expect(go(t3, t2)).toMatchObject({ landing: true, to: PLACES.C })
  expect(effects(t1, t0, null, []).map(e => [e.kind, e.star])).toEqual([['launched', 'A']])
  expect(effects(t3, t2, null, []).map(e => [e.kind, e.star])).toEqual([['settled', 'C']])
})

test('a civilization is shown its own news and what it has just found, never what others did', () => {
  const before = record(4, [], { A: 0, B: 1 }), now = record(5, [], { A: 0, B: 1, C: 1 })
  const view = (turn: number, guess: string) => ({ briefing: { turn }, survey: [{ star: 'B', guess }] }) as unknown as View
  expect(effects(now, before, 0, [view(4, 'unclear'), view(5, 'likely')]).map(e => [e.kind, e.star])).toEqual([['found', 'B']])
  expect(effects(now, before, 0, [view(4, 'likely'), view(5, 'likely')])).toEqual([])
})

test('a star always looks the same, and stars differ', () => {
  expect(sunOf('S001')).toBe(sunOf('S001'))
  expect(new Set(Array.from({ length: 288 }, (_, i) => sunOf(`S${i}`).name)).size).toBeGreaterThan(12)
})

test('planets come in the numbers that surveys find', () => {
  const stars = Array.from({ length: 30000 }, (_, i) => sunOf(`X${i}`)).filter(s => !s.pair), of = (name: string) => stars.filter(s => s.name === name)
  const each = (set: typeof stars, f: (p: ReturnType<typeof planetsOf>[0]) => boolean) => set.flatMap(planetsOf).filter(f).length / set.length
  expect(each(of('Red dwarf'), p => p.earths >= 1 && p.earths < 4)).toBeCloseTo(2.5, 0)
  expect(Math.abs(each(of('Sun-like star'), p => p.earths > 7 && p.au > 2 && p.au < 8) - 0.14)).toBeLessThan(0.03)
  for (const s of stars.slice(0, 500)) expect(planetsOf(s).every((p, i, all) => !i || p.au > all[i - 1].au)).toBe(true)
})

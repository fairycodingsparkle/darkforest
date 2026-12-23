import { expect, test } from 'vitest'
import { currentAdviser, defaultPlan, debrief, explainEnding, challenge, challengeLink, daily } from './practice'
import type { TurnRecord } from './api'

test('practice links only share an initial galaxy', () => {
  const url = new URL('https://example.org/forest/?seat=secret#/game/g?watch=private')
  const save = { seed:'cold + distant / 23', turns:60, history:[[{do:'speak' as const, text:'my secret'}]] }
  const link = challengeLink(url,save)
  expect(link).toBe('https://example.org/forest/#/practice?seed=cold+%2B+distant+%2F+23&turns=60')
  expect(challenge(new URL(link).hash)).toEqual({seed:save.seed, turns:60})
})

test('practice links reject malformed lengths, control characters and oversize seeds', () => {
  for (const query of ['seed=x&turns=61','seed=%00&turns=24','seed=' + '☀'.repeat(22) + '&turns=100','turns=24']) {
    expect(challenge('#/practice?' + query)).toBeUndefined()
  }
})

test('the shared galaxy changes on the UTC date boundary', () => {
  expect(daily(new Date('2026-12-22T19:00:00-08:00'))).toBe('night-2026-12-23')
})

test('the debrief counts only our lost worlds and ends at our last decision', () => {
  const data = [
    { turn: 0, civs: [{ worlds: 1, legacy: 0 }], log: [] },
    { turn: 1, civs: [{ worlds: 2, legacy: 2, orders: [{ do: 'launch', cargo: 'settlers', to: 'A' }] }],
      log: [{ kind: 'settle', civ: 0, star: 'B' }, { kind: 'destroyed', civ: 0, target: 1, star: 'C' }] },
    { turn: 2, civs: [{ worlds: 0, legacy: 5, orders: [] }], log: [
      { kind: 'destroyed', civ: 1, target: 0, star: 'B' }, { kind: 'starved', civ: 0, star: 'D' },
      { kind: 'starved', civ: 1, star: 'E' }, { kind: 'extinct', civ: 0 },
    ] },
    { turn: 3, civs: [{ worlds: 0, legacy: 5, orders: [] }], log: [{ kind: 'starved', civ: 0, star: 'F' }] },
  ] as TurnRecord[]
  const out = debrief(data, 2)
  expect(out).toMatchObject({ peak: 2, dry: 1, destroyed: 1 })
  expect(out.moments.map(m => [m.turn, m.star])).toEqual([
    [1, 'A'], [1, 'B'], [2, 'B'], [2, 'D'], [2, undefined], [2, undefined],
  ])
  expect(out.moments.at(-1)?.text).toContain('+3')
})

test('long practice switches after turn 60, including after a rewind or manual override', () => {
  const long = defaultPlan(100)
  expect(currentAdviser(long, 61)).toBe('raider')
  expect(currentAdviser(long, 60)).toBe('sprawler')
  expect(currentAdviser(defaultPlan(60), 60)).toBe('sprawler')
  expect(currentAdviser(defaultPlan(24), 24)).toBe('builder')
  expect(currentAdviser('refuge', 61)).toBe('refuge')
})

test('versioned challenge links keep grid geometry, legacy links keep the old layout', () => {
  const url = new URL('https://example.org/#/practice')
  const save = { seed:'course-134', turns:100, history:[], grid:true }
  const link = challengeLink(url, save)
  expect(challenge(new URL(link).hash)).toEqual({seed:save.seed, turns:100, grid:true})
  expect(challenge('#/practice?seed=course-134&turns=100')).toEqual({seed:save.seed, turns:100})
})

test('the last civilization can win early without qualifying for final scoring', () => {
  const result = {winner:0, qualified:[false,false]}
  expect(explainEnding({...result, ending:'last_alive'})).toContain('wins immediately')
  expect(explainEnding({...result, ending:'no_survivor'})).toContain('tiebreak')
  expect(explainEnding({winner:1, qualified:[false,true], ending:'final_turn'})).toContain('needed a supplied world')
})

import { expect, test } from 'vitest'
import type { Order, Replay, TurnRecord, View } from './api'
import { acts, conversation, describe, glows, lightOf, palette, readings, standing, voiceAt } from './logic'

test('messages show who really received them', () => {
  const say = (star: string | undefined, arrives?: number) => ({ kind: 'speak', text: '', civ: 0, star, arrives, message: { identity: 'Vesper#1', text: 'hi', to_everyone: !star, terms: false } })
  const turn = (n: number, log: unknown[], owner?: number) => ({ turn: n, log, worlds: owner == null ? {} : { S001: { owner } } }) as unknown as TurnRecord
  const t = [turn(0, [], 1), turn(1, [say('S001', 2), say('S002', 2), say('S001', 9), say(undefined)], 1), turn(2, [], 3)]
  expect(conversation(t, 2).map(m => [m.to, m.toCiv])).toEqual([['everyone', undefined], ['S001, arriving turn 9', undefined], ['S002, where nobody heard it', undefined], ['S001', 3]])
  expect(conversation(t, 1).at(-1)!.to).toBe('S001, arriving turn 2')
})

test('only outside agents get colors, whatever their number', () => {
  const c = palette([{ name: 'x', scripted: 'hermit' }, { name: 'A' }, { name: 'y', scripted: 'raider' }, { name: 'B' }] as Replay['civilizations'])
  expect([0, 1, 2, 3].map(c)).toEqual(['var(--gray)', 'var(--civ-1)', 'var(--gray)', 'var(--civ-2)'])
})

test('readings skip turns without evidence, and orders read as sentences', () => {
  const v = [99, 2].map((error, i) => ({ briefing: { turn: i + 1 }, survey: [{ star: 'S001', heat: 3, error }] })) as unknown as View[]
  expect(readings(v, 'S001')).toEqual([{ turn: 2, heat: 3, error: 2 }])
  expect(describe({ do: 'launch', cargo: 'weapon', to: 'S007', speed: 'fast', via: 'S002' })).toBe('Launch a weapon to S007, fast speed via S002')
})

test('a doubtful reading gives less light and spreads wider, and an unread star gives none', () => {
  const star = (id: string, heat: number, error: number) => ({ star: id, x: 1, y: 2, heat, error })
  const [own, sure, unsure, cold, ...rest] = glows({ briefing: { worlds: [{ star: 'S000', x: 0, y: 0, heat: 5 }] }, survey: [star('S001', 10, 0.5), star('S002', 10, 8), star('S003', -4, 2), star('S004', 0, 99)] } as unknown as View, 6)
  expect(own.own && !sure.own && rest.length === 0).toBe(true)
  expect([sure.x, sure.y]).toEqual([6, 12])
  expect(unsure.light).toBeLessThan(sure.light)
  expect(unsure.spread).toBeGreaterThan(sure.spread)
  expect(cold.light).toBe(0)
})

test('orders are grouped by what they do, and the dead rank below the living', () => {
  const all = acts([{ do: 'grow', world: 'S001', levels: 2 }, { do: 'launch', cargo: 'weapon', to: 'S007' }, { do: 'grow', world: 'S002' }, { do: 'speak', text: 'hi' }] as Order[])
  expect(all.map(([verb, a]) => [verb, a.map(x => x.text)])).toEqual([['Grow', ['S001 +2', 'S002']], ['Strike', ['S007']], ['Message', ['everyone']]])
  expect(all[1][1][0]).toMatchObject({ star: 'S007', hostile: true })
  const civs = [{ alive: true, legacy: 5 }, { alive: false, legacy: 90 }, { alive: true, legacy: 9 }] as TurnRecord['civs']
  expect([0, 1, 2].map(n => standing(civs, n))).toEqual([2, 3, 1])
})

test('a voice is a message first, then a loss, then a changed mind, and an agent’s own view hears only itself', () => {
  const civs = [{ name: 'A' }, { name: 'B' }, { name: 'S', scripted: 'raider' }] as Replay['civilizations']
  const turn = (n: number, intents: string[], log: object[] = []) => ({ turn: n, log, worlds: {}, civs: intents.map(intent => ({ intent })) })
  const turns = [turn(0, ['', '', '']), turn(1, ['Hide. 1 worlds.', 'Expand.', 'x']), turn(2, ['Hide. 2 worlds.', 'Expand.', 'y'], [{ kind: 'destroyed', civ: 2, target: 1, star: 'S009' }]), turn(3, ['Hide. 3 worlds.', 'Expand.', 'z'], [{ kind: 'speak', civ: 0, message: { text: 'Hello' } }])] as unknown as TurnRecord[]
  expect(voiceAt(turns, civs, 3, null)).toEqual({ turn: 3, civ: 0, kind: 'said', text: 'Hello' })
  expect(voiceAt(turns, civs, 2, null)).toMatchObject({ civ: 1, kind: 'fell', text: 'loses S009.' })
  expect(voiceAt(turns, civs, 2, 0)).toMatchObject({ turn: 1, civ: 0, kind: 'thought' })
  expect(lightOf(turns, 3)).toMatchObject([{ star: 'S009', turn: 2, civ: 1 }])
})

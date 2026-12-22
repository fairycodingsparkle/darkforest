import { expect, test } from 'vitest'
import type { Replay, TurnRecord, View } from './api'
import { conversation, describe, palette, readings } from './logic'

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

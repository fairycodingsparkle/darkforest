import { expect, test } from 'vitest'
import type { Briefing, GameEvent, TurnRecord } from './api'
import { conversation, describe, estimate, keyMoments, readings, wedges } from './logic'

test('estimates weight precise readings and ignore light from before the game', () => {
  const at = (turn: number, signal_from_turn: number, signal: number, signal_sd: number) => ({ turn, stars: [{ id: 'S01', signal, signal_sd, signal_from_turn }] }) as unknown as Briefing
  const rs = readings([at(1, 0, 99, 1), at(2, 1, 10, 1), at(3, 2, 0, 2)], 'S01')
  expect(rs).toHaveLength(3)
  expect(estimate(rs)!.mean).toBeCloseTo(8)
  expect(estimate(rs)!.n).toBe(2)
  expect(estimate(rs.slice(0, 1))).toBeNull()
})

test('only events with a bearing become wedges', () => {
  const e = [{ kind: 'scanned', text: '', star: 'S01', bearing: 0 }, { kind: 'message', text: '', channel: 'hail', heard_at: 'S02', bearing: 90 }, { kind: 'colony', text: '', star: 'S03' }] as GameEvent[]
  expect(wedges(e)).toEqual([{ star: 'S01', bearing: 0, sd: 8 }, { star: 'S02', bearing: 90, sd: 12 }])
})

test('orders read as sentences', () => {
  expect(describe({ type: 'strike', star: 'S07', origin: 'S02' })).toBe('Strike S07 from S02')
  expect(describe({ type: 'accord', partner: 'VEIL', active: false })).toBe('Withdraw accord with VEIL')
})

test('the conversation shows who really received each message', () => {
  const beam = (star: string, arrives: number, signed = 'VEIL') => ({ kind: 'beam', text: '', civ: 'VEIL', star, arrives, message: 'hi', signed, energy: 0, intel: [] })
  const turn = (n: number, events: unknown[], owner: string | null) => ({ turn: n, events, stars: { S01: { owner }, S02: { owner: null } } })
  const h = [turn(0, [], 'CAIRN'), turn(1, [beam('S01', 2), beam('S02', 2), beam('S01', 9, 'LANTERN')], 'CAIRN'), turn(2, [{ kind: 'strike', text: 'boom' }, { kind: 'tech', text: 'x' }], 'EMBER')] as unknown as TurnRecord[]
  expect(conversation(h, 2).map(t => [t.to, t.signed])).toEqual([['S01, arriving turn 9', 'LANTERN'], ['S02, where nobody heard it', undefined], ['EMBER', undefined]])
  expect(conversation(h, 1)[2].to).toBe('S01, arriving turn 2')
  expect(keyMoments(h, 2).map(k => k.event.text)).toEqual(['boom'])
})

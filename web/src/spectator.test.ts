import { expect, test } from 'vitest'
import type { Replay, TurnRecord, View } from './api'
import { conversation } from './logic'
import { bookmark, cameraTarget, diplomacy, highlights, observations, recap, turnLink } from './spectator'

const record = (turn: number, log: unknown[] = [], scores = [0, 0]) => ({
  turn, log, craft: [], civs: scores.map(legacy => ({ legacy, alive: true, worlds: 1 })), worlds: { S001: { owner: 1, capital: true } },
}) as unknown as TurnRecord
const replay = (turns: TurnRecord[]) => ({
  game: {}, stars: { S001: [0, 1] }, civilizations: [{ name: 'North' }, { name: 'South', scripted: 'hermit' }], turns,
}) as unknown as Replay

test('turn links restore agent zero and setup without credentials or extra URL parameters', () => {
  const base = new URL('https://host:8080/sub/?host=private#/game/abc?watch=private&code=private')
  const link = turnLink(base, 'abc', 0, 'S001', 0)
  expect(link).toBe('https://host:8080/sub/#/game/abc?turn=0&star=S001&eyes=0')
  expect(bookmark(new URL(link).hash, replay([record(0)]))).toEqual({ turn: 0, star: 'S001', eyes: 0 })
})

test('invalid bookmarks cannot open scripted views, unknown stars, or future turns', () => {
  const data = replay([record(0), record(1)])
  expect(bookmark('?turn=999&star=constructor&eyes=1', data)).toEqual({ turn: 1, star: null, eyes: null })
  expect(bookmark('?turn=-4&star=oops&eyes=99', data)).toEqual({ turn: null, star: null, eyes: null })
})

test('the reel picks a single agent event over scripted actions and bounds long matches', () => {
  const strike = { kind: 'strike', text: 'strikes S001', star: 'S001', civ: 0, target: 1 }
  const events = [record(0), record(1, [{ kind: 'extinct', civ: 1 }, strike])]
  expect(highlights(replay(events))).toMatchObject([{ turn: 1, star: 'S001', text: 'North strikes S001 · South' }])
  const reel = highlights(replay(Array.from({ length: 100 }, (_, i) => record(i, [strike]))))
  expect(reel).toHaveLength(10)
  expect(reel.at(-1)!.turn).toBeGreaterThan(80)
  expect(reel.map(h => h.turn)).toEqual(reel.map(h => h.turn).sort((a, b) => a - b))
})

test('the recap follows changes in sole leadership across ties and needs the final outcome', () => {
  const data = replay([record(0), record(1, [], [2, 4]), record(2, [], [4, 4]), record(3, [], [7, 5])])
  expect(recap(data)).toBeUndefined()
  data.game.outcome = { winner: 0, ranking: [0, 1], qualified: [true, true], legacy: [7, 5], ending: 'final_turn', last_turn: 3 }
  expect(recap(data)).toContain('turn 3, North took the legacy lead among living civilizations from South')
})

test('diplomacy counts delivered messages and weapon outcomes once in their actual direction', () => {
  const beam = { kind: 'speak', civ: 0, star: 'S001', arrives: 2, message: { terms: true } }
  const turns = [record(0), record(1, [beam, { ...beam, star: undefined }]), record(2, [{ kind: 'destroyed', civ: 1, target: 0 }])]
  expect(diplomacy(turns, 1, conversation(turns, 1))).toEqual([])
  expect(diplomacy(turns, 2, conversation(turns, 2))).toEqual([
    { from: 0, to: 1, messages: 1, terms: 1, strikes: 0, losses: 0 },
    { from: 1, to: 0, messages: 0, terms: 0, strikes: 1, losses: 1 },
  ])
})

test('comparison labels use each briefing and distinguish old facts from current readings', () => {
  const view = { briefing: { worlds: [{ star: 'A', heat: 8 }] }, survey: [
    { star: 'A', guess: 'quiet' }, { star: 'B', fact: { inhabited: false, turn: 2 }, heat: 3, error: 1 },
    { star: 'C', guess: 'unclear', error: 99 },
  ] } as unknown as View
  expect([...observations(view).values()]).toEqual(['Own · 8.0', 'Empty T2 · 3.0 ± 1.0', 'unclear'])
})

test('automatic camera follows the chosen agent and holds position on unrelated turns', () => {
  const data = replay([record(0), record(1, [
    { kind: 'destroyed', star: 'S002', civ: 1 },
    { kind: 'settle', star: 'S001', civ: 0 },
  ])])
  expect(cameraTarget(data, 0, null)).toBeUndefined()
  expect(cameraTarget(data, 1, null)).toBe('S001')
  expect(cameraTarget(data, 1, 1)).toBe('S002')
})

test('unqualified survivors do not imply extinction', () => {
  const data = replay([record(0), record(1)])
  data.game.outcome = { winner: 0, ranking: [0, 1], qualified: [false, false], legacy: [1, 1], ending: 'no_survivor', last_turn: 1 }
  expect(recap(data)).toContain('No civilization qualified. North won the tiebreak.')
})

test('highlight the first weapon launch once, following the route to its destination', () => {
  const first = { id:'C1', cargo:'weapon' as const, owner:0, launched:1, arrives:12, route:['S003','S002','S001'] }
  const data = replay([record(0), record(1), record(2)])
  data.turns[1].craft = [{...first, cargo:'relay'}, first]
  data.turns[2].craft = [first, {...first, id:'C2', launched:2}]
  expect(highlights(data)).toMatchObject([{
    turn:1, star:'S003', text:'North launches a weapon from S003 toward S001 · due turn 12',
  }])
  expect(cameraTarget(data, 1, 1)).toBeUndefined()
})

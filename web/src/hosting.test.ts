import { test, expect } from 'vitest'
import { checkSettings, defaults, rivalsAtTwelve, settings } from './hosting'

test('automatic population and random map stay server-selected', () => {
  const request = settings(' Night ', defaults)
  expect(request.name).toBe('Night')
  for (const key of ['seed','scripted','turn_seconds','pace']) expect(request).not.toHaveProperty(key)
  expect(request.rules).toEqual({turns:100, archaeology:false})
  expect(request.private).toBe(false)
  expect(request.live_spectators).toBe(true)
})

test('a private duel can explicitly disable spectators and bots', () => {
  const duel = {...defaults, agents:2, stars:24, scripted:'0', invite:true, live:false, fixed:true, limit:'120'}
  expect(checkSettings(duel)).toBeUndefined()
  expect(settings('Duel',duel)).toMatchObject({private:true, scripted:0, live_spectators:false, pace:'fixed'})
  expect(settings('Duel',{...duel,limit:''})).not.toHaveProperty('pace')
  expect(checkSettings({...duel,agents:1})).toMatch(/opponent/)
  expect(checkSettings({...duel,scripted:'3'})).toMatch(/room for 4/)
  expect(checkSettings({...duel,seed:'🌌'.repeat(26)})).toMatch(/bytes/)
})

test('blocked storage still allows a host to manage the current game', async () => {
  const {keysFor, saveKeys, temporaryAccess} = await import('./api')
  // Vitest runs in Node without browser storage.
  saveKeys('trial', {host: 'local host', code: 'local code'})
  saveKeys('trial', {spectator: 'local viewer'})
  expect(temporaryAccess('trial')).toBe(true)
  expect(keysFor('trial')).toEqual({host:'local host', code:'local code', spectator:'local viewer'})
  expect(keysFor('other')).toEqual({})
})

test('density counts agent seats and the optional upkeep only changes that rule', () => {
  expect(rivalsAtTwelve(defaults)).toBe('21')
  expect(rivalsAtTwelve({...defaults, stars:24})).toBeUndefined()
  expect(rivalsAtTwelve({...defaults, stars:24, agents:2})).toBe('0')
  const game = settings('Wide', {...defaults, upkeep:4})
  expect(game.rules).toEqual({turns:100, archaeology:false, distance_upkeep:4})
  expect(game).not.toHaveProperty('scripted')
})

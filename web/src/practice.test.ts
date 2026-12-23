import { expect, test } from 'vitest'
import { challenge, challengeLink, daily } from './practice'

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

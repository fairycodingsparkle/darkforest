// Exercise the actual browser module on Node without a game server or a DOM.
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'

const binary = readFileSync(new URL('./src/generated/practice.wasm', import.meta.url))
const module = await WebAssembly.compile(binary)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const wasm = (await WebAssembly.instantiate(module)).exports
const input = wasm.practice_input()
const rotate = process.argv[3] === '--rotate'
const samples = Number(process.argv[2] ?? 1)
assert(Number.isSafeInteger(samples) && samples >= 1 && samples <= 10000)
function call(request) {
  const bytes = Buffer.from(JSON.stringify(request))
  assert(bytes.length <= 1024 * 1024)
  new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes)
  const len = wasm.practice_run(bytes.length)
  return JSON.parse(Buffer.from(wasm.memory.buffer, wasm.practice_output(), len).toString())
}

// Pin the same edge cases as the native test, and preserve old browser saves.
const fixed = { action:'start', turns:100, history:[], seed:'course-134' }
// Historical hypot differs between Rust toolchains. Missing flags must
// restore with the old calculation, whatever that build's result was.
assert.deepEqual(call(fixed), call({...fixed, grid:false}))
assert.equal(call({...fixed, grid:true}).view.briefing.capital, 'S041')
assert.equal(call({...fixed, grid:true, seed:'course-1697'}).view.briefing.capital, 'S067')
let edge = call({...fixed, grid:true, seed:'course-1708'})
for (let turn = 1; !edge.replay; turn++) {
  edge = call({ action:'play', turn, orders:edge.suggestions.sprawler })
}
assert.equal(edge.replay.turns[15].civs[3].orders[0].to, 'S099')

for (const turns of [24, 60, 100]) {
  const started = performance.now()
  let decisions = 0, wins = 0, survivors = 0, restores = 0
  for (let i = 0; i < samples; i++) {
    const seed = 'table-' + i, history = []
    const start = () => call({ action: 'start', seed, turns, history, grid:true })
    let result = start()
    assert(result.view)
    assert(call({ action:'play', turn:2, orders:[] }).error)
    assert(call({ action:'quote', turn:1, orders:[{do:'grow',world:'S999'}] }).error)
    while (!result.replay) {
      const turn = history.length + 1
      assert(turn <= turns)
      assert.deepEqual(Object.keys(result).sort(), ['flights','rules','size','suggestions','view'])
      const b = result.view.briefing
      assert.equal(b.turn, turn)
      assert.deepEqual(result.flights.map(f => f.id), b.craft.map(c => c.id))
      assert(!result.view.survey.some(s => 'owner' in s))
      const plans = Object.values(result.suggestions)
      const orders = rotate ? plans[(i + turn) % plans.length] : result.suggestions.builder
      assert.equal(Object.keys(result.suggestions).length, 6)
      if (rotate || i % 25 === 0) for (const plan of plans) {
        const error = call({action:'quote', turn, orders: plan}).error
        assert(!error, [seed,turns,turn,error,JSON.stringify(plan)].join(' '))
      }
      const q = call({ action:'quote', turn, orders })
      assert(!q.error, [seed,turns,turn,q.error].join(' '))
      assert.equal(q.quotes.length, orders.length)
      assert(q.quotes.reduce((sum,o) => sum + o.energy, 0) <= b.energy + .001)
      history.push(orders)
      result = call({ action:'play', turn, orders })
      assert(!result.error, result.error)
      decisions++
    }
    const { game, turns:records } = result.replay
    assert.equal(game.status, 'finished')
    assert.equal(records.length, game.outcome.last_turn + 1)
    assert.equal(result.views.length, game.outcome.last_turn)
    assert.equal(game.seed, seed)
    wins += Number(game.outcome.winner === 0)
    survivors += Number(records.at(-1).civs[0].alive)
    if (!(i % 25)) {
      assert.deepEqual(start(), result)
      restores++
    }
    if ((i+1) % 100 === 0) console.log(turns, i+1, 'games completed')
  }
  console.log(JSON.stringify({turns,samples,decisions,wins,survivors,restores,
    seconds:(performance.now()-started)/1000,bytes:wasm.memory.buffer.byteLength}))
}

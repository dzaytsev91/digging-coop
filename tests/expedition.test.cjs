const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('new expeditions have over 100 m of diggable ground and a deep final objective', () => {
  const state = game.createGame(17)
  assert.ok(state.terrain.bedrock(0, -104, 0) < 0)
  assert.ok(game.capsules.at(-1).depth >= 100)
})

test('credits buy placeable lamps and a wider shovel', () => {
  const state = game.createGame(17)
  const point = { x: 0.5, y: 0, z: 0.5 }
  const direction = { x: 0, y: -1, z: 0 }
  game.excavate(state, { point, direction })
  const starting = state.terrain.cuts[0].radius
  assert.ok(starting < 0.5)
  assert.equal(game.buyLamp(state), false)
  state.cargo[game.minerals.findIndex(mineral => mineral.key === 'gold')] = 2
  game.exchange(state)
  assert.equal(game.buyLamp(state), true)
  assert.equal(game.mountLamp(state, { x: 0.5, y: -0.15, z: 0.5 }), true)
  assert.equal(game.mountLamp(state, { x: 0.5, y: -0.15, z: 0.5 }), false)
  assert.equal(game.buy(state, 'radius'), true)
  game.excavate(state, { point: { ...point, x: 1.5 }, direction })
  assert.ok(state.terrain.cuts[1].radius > starting * 1.35)
  const reopened = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.equal(reopened.placedLamps.length, 1)
  assert.equal(reopened.lamps, 0)
  assert.equal(reopened.terrain.cuts.length, 2)
})

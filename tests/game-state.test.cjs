const assert = require('node:assert/strict')
const test = require('node:test')
const { createGame, excavate, exchange, buy, recharge, rechargePrice, serialize, restore, upgrades, capsules } =
  require('../logic.js')

const down = { x: 0, y: -1, z: 0 }

test('resources can be exchanged for a working battery upgrade', () => {
  const state = createGame(123)
  const coal = state.terrain.nearby({xMin: -6, xMax: 6, yMin: -33, yMax: -31, zMin: -6, zMax: 6})
    .filter(deposit => deposit.mineral === 2).slice(0, 6)
  assert.equal(coal.length, 6)
  for (const deposit of coal) {
    state.terrain.cut({ x: deposit.x, y: deposit.y + 0.48, z: deposit.z, radius: 0.76 })
    assert.equal(excavate(state, { deposit }).status, 'ore')
  }
  assert.ok(exchange(state) >= upgrades.battery.costs[0])
  assert.equal(buy(state, 'battery'), true)
  assert.equal(state.charge, upgrades.battery.values[0] - 6)
  state.charge = 0
  const point = { x: 0, y: 0, z: 0 }
  assert.equal(excavate(state, { point, direction: down }).status, 'charge')
  state.credits += rechargePrice
  recharge(state)
  assert.equal(state.charge, upgrades.battery.values[1])
})

test('restoring progress keeps excavations and all three capsule discoveries', () => {
  const state = createGame(123)
  for (const { x, depth, z } of capsules) {
    const deposit = state.terrain.depositAt(x, depth, z)
    state.terrain.cut({ x: deposit.x, y: deposit.y + 0.48, z: deposit.z, radius: 0.76 })
    assert.equal(excavate(state, { deposit }).status, 'capsule')
  }
  const restored = restore(JSON.parse(JSON.stringify(serialize(state))))
  assert.deepEqual(restored.found, [true, true, true])
  assert.equal(restored.terrain.cuts.length, 3)
  assert.equal(restored.charge, upgrades.battery.values[0] - 3)
})

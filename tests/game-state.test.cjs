const assert = require('node:assert/strict')
const test = require('node:test')
const { createGame, rescue, excavate, exchange, buy, recharge, rechargePrice, serialize, restore, upgrades, capsules } =
  require('../logic.js')

const down = { x: 0, y: -1, z: 0 }

test('resources can be exchanged for a working battery upgrade', () => {
  const state = createGame(123)
  const copper = state.terrain.nearby({xMin: -6, xMax: 6, yMin: -33, yMax: -31, zMin: -6, zMax: 6})
    .filter(deposit => deposit.mineral === 2).slice(0, 8)
  assert.equal(copper.length, 8)
  for (const deposit of copper) {
    state.terrain.cut({ x: deposit.x, y: deposit.y + 0.48, z: deposit.z, radius: 0.54 })
    assert.equal(excavate(state, { deposit }).status, 'ore')
  }
  assert.ok(exchange(state) >= upgrades.battery.costs[0])
  assert.equal(buy(state, 'battery'), true)
  assert.equal(state.charge, upgrades.battery.values[0] - 8)
  state.charge = 0
  const point = { x: 0, y: 0, z: 0 }
  assert.equal(excavate(state, { point, direction: down }).status, 'charge')
  state.credits += rechargePrice(state)
  recharge(state)
  assert.equal(state.charge, upgrades.battery.values[1])
  rescue(state)
  const saved = restore(serialize(state))
  assert.equal(saved.digCount, 8)
  assert.equal(saved.mineralsMined, 8)
  assert.equal(saved.partialStats, false)
})

test('restoring progress keeps excavations and all three capsule discoveries', () => {
  const state = createGame(123)
  for (const { x, depth, z } of capsules) {
    const deposit = state.terrain.depositAt(x, depth, z)
    state.terrain.cut({ x: deposit.x, y: deposit.y + 0.48, z: deposit.z, radius: 0.76 })
    assert.equal(excavate(state, { deposit }).status, 'capsule')
    assert.equal(state.won, depth === capsules.at(-1).depth)
  }
  const restored = restore(JSON.parse(JSON.stringify(serialize(state))))
  assert.deepEqual(restored.found, [true, true, true])
  assert.equal(restored.won, true)
  assert.equal(restored.digCount, 0)
  assert.equal(restored.mineralsMined, 0)
  const legacy = {...serialize(state), won:false, record:106.64}
  delete legacy.digCount
  delete legacy.mineralsMined
  const migrated = restore(serialize(restore(legacy)))
  assert.equal(migrated.won, true)
  assert.equal(migrated.record, 106.64)
  assert.equal(migrated.partialStats, true)
  assert.equal(migrated.digCount, 0)
  assert.equal(restored.terrain.cuts.length, 3)
  assert.equal(restored.charge, upgrades.battery.values[0] - 3)
})

test('rescue forfeits all cargo and shovel charge and saves a safe surface position', () => {
  const state = createGame(123)
  state.cargo[2] = 4
  state.treasureCargo[1] = 1
  state.credits = 89
  state.levels.radius = 2
  state.record = 17
  state.position = {x: 1, y: -17, z: 2, yaw: 2, pitch: 0, vy: -4}
  state.terrain.cut({x: 1, y: -17, z: 2, radius: 1})
  rescue(state)
  const saved = restore(serialize(state))
  assert.ok(saved.cargo.every(count => count === 0))
  assert.ok(saved.treasureCargo.every(count => count === 0))
  assert.equal(saved.charge, 0)
  assert.equal(saved.credits, 89)
  assert.equal(saved.levels.radius, 2)
  assert.equal(saved.record, 17)
  assert.equal(saved.terrain.cuts.length, 1)
  assert.equal(saved.position.y, 0.14)
  assert.equal(saved.position.vy, 0)
  assert.ok(recharge(saved, true))
})

test('old saves keep inventory and ignore health and unfinished falls', () => {
  const s = createGame(5)
  s.cargo[1] = 3
  const loaded = restore({...serialize(s),health:1,fallDistance:88})
  assert.equal(loaded.cargo[1],3)
  assert.ok(!('health' in loaded) && !('fallDistance' in loaded))
})

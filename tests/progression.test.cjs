const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('a rich player cannot max out gear before reaching the deepest mineral band', () => {
  const state = game.createGame(5)
  state.credits = 100000
  state.record = 100
  for (const [item, upgrade] of Object.entries(game.upgrades)) {
    assert.ok(upgrade.costs.length >= 5)
    while (game.buy(state, item)) {}
    assert.ok(state.levels[item] < upgrade.costs.length)
  }
  state.record = 108
  for (const [item, upgrade] of Object.entries(game.upgrades)) {
    assert.ok(game.buy(state, item))
    assert.equal(state.levels[item], upgrade.costs.length)
  }
})

test('the metal detector pings faster as the distance decreases', () => {
  assert.ok(game.detectorInterval(3.9) > game.detectorInterval(2.5))
  assert.ok(game.detectorInterval(2.5) > game.detectorInterval(1))
  assert.ok(game.detectorInterval(0) >= 0.1)
})

const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('each requested depth band contains only its allowed mix of minerals', () => {
  const { terrain } = game.createGame(17)
  const expected = [
    [0, 10, ['stone']],
    [10, 30, ['stone', 'coal']],
    [30, 50, ['coal', 'copper']],
    [50, 70, ['coal', 'copper', 'iron']],
    [70, 80, ['copper', 'iron', 'silver']],
    [80, 88, ['iron', 'silver', 'gold']],
    [88, 96, ['silver', 'gold', 'platinum']],
    [96, 104, ['gold', 'platinum', 'ruby']],
    [104, 108, ['platinum', 'ruby', 'opal', 'amethyst']],
    [108, 112, ['ruby', 'sapphire', 'emerald', 'diamond']],
  ]
  for (const [minimum, maximum, keys] of expected) {
    for (let depth = minimum; depth < maximum; depth++) {
      const deposits = terrain.nearby({ xMin: -11, xMax: 11, yMin: -depth - 0.99, yMax: -depth, zMin: -11, zMax: 11 })
        .filter(deposit => deposit.mineral !== undefined)
      const actual = [...new Set(deposits.map(deposit => game.minerals[deposit.mineral]?.key))].sort()
      assert.deepEqual(actual, [...keys].sort(), 'Incorrect minerals at ' + depth + ' m')
    }
  }
})

test('the first shovel strike takes one second and each paid upgrade reduces it', () => {
  const state = game.createGame(17)
  assert.equal(game.shovelTime(state), 1)
  assert.equal(game.buy(state, 'speed'), false)
  state.record = 108
  for (const seconds of [0.79, 0.62, 0.49, 0.4, 0.33]) {
    state.credits = game.upgrades.speed.costs[state.levels.speed]
    assert.equal(game.buy(state, 'speed'), true)
    assert.equal(game.shovelTime(state), seconds)
  }
})

test('cargo from before mineral bands preserves its mineral types and quantities', () => {
  const state = game.restore({version: 3, seed: 17, cargo: [2, 1, 1]})
  for (const [key, amount] of [['copper', 2], ['amethyst', 1], ['opal', 1]]) {
    assert.equal(state.cargo[game.minerals.findIndex(mineral => mineral.key === key)], amount)
  }
  assert.equal(game.cargoCount(state), 4)
})

const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('gear unlocks at 10 metre intervals after the initial upgrade', () => {
  const state = game.createGame(5)
  state.credits = 100000
  for (const [item, upgrade] of Object.entries(game.upgrades)) {
    state.record = 0
    assert.ok(game.buy(state, item))
    for (let depth=10;depth<=40;depth+=10) {
      state.record = depth - .01
      assert.equal(game.buy(state,item),false)
      state.record = depth
      assert.ok(game.buy(state,item))
    }
    assert.equal(state.levels[item], upgrade.costs.length)
  }
})

test('the metal detector pings faster when closer and aimed more accurately', () => {
  assert.ok(game.detectorInterval(3.9) > game.detectorInterval(2.5))
  assert.ok(game.detectorInterval(2.5) > game.detectorInterval(1))
  assert.ok(game.detectorInterval(0) >= 0.1)
  assert.ok(game.detectorInterval(2.5,-1) > game.detectorInterval(2.5,0))
  assert.ok(game.detectorInterval(2.5,0) > game.detectorInterval(2.5,1))
})

test('every jetpack level has 30 percent less lift and burns fuel 30 percent faster', () => {
  const state = game.createGame(5)
  for (const [index,thrust] of [24,30,39,43,48].entries()) {
    const level = game.jetpackStats(state,index+1)
    assert.ok(Math.abs((level.thrust-game.gravity)/(thrust-game.gravity)-.7)<1e-10)
    assert.ok(level.thrust > game.gravity)
  }
  assert.equal(game.jetpackBurnRate,1.3)
})

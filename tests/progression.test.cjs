const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('each purchase advances one level at zero depth and cannot skip or repeat a tier', () => {
  for (const [item, upgrade] of Object.entries(game.upgrades)) {
    const state = game.createGame(5)
    state.credits = 100000
    for (const [level,cost] of upgrade.costs.entries()) {
      const before = state.credits
      assert.equal(game.buy(state,item,level+2),false)
      assert.equal(game.buy(state,item),true)
      assert.equal(game.buy(state,item,level+1),false)
      assert.equal(state.levels[item],level+1)
      assert.equal(state.credits,before-cost)
    }
    assert.equal(game.buy(state,item),false)
  }
})

test('an unaffordable upgrade buys nothing and mid-tier equipment needs another charge to reach bottom', () => {
  const state = game.createGame(5)
  state.credits = game.upgrades.radius.costs[0]-1
  assert.equal(game.buy(state,'radius'),false)
  assert.equal(state.levels.radius,0)
  assert.equal(state.credits,game.upgrades.radius.costs[0]-1)
  for (const item of ['radius','battery','speed']) state.levels[item]=3
  assert.ok(game.shovelTime(state)>=.8)
  assert.ok(game.shovelRadius(state)*1.33*game.capacity(state,'battery')<85)
  assert.ok(game.upgrades.radius.values[5]*1.33*game.upgrades.battery.values[5]>112)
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
  for (const [index,thrust] of [24,27,31,36,43].entries()) {
    const level = game.jetpackStats(state,index+1)
    assert.ok(Math.abs((level.thrust-game.gravity)/(thrust-game.gravity)-.7)<1e-10)
    assert.ok(level.thrust > game.gravity)
  }
  assert.equal(game.jetpackBurnRate,1.3)
})

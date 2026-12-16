const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('money alone unlocks any target level and skipped levels cost exactly the same', () => {
  for (const [item, upgrade] of Object.entries(game.upgrades)) {
    const direct = game.createGame(5), gradual = game.createGame(5)
    const total = upgrade.costs.reduce((a,b)=>a+b,0)
    direct.credits = gradual.credits = total
    assert.ok(game.buy(direct,item,3))
    assert.equal(direct.levels[item],3)
    assert.equal(direct.credits,upgrade.costs[3]+upgrade.costs[4])
    for (const invalid of [3,0,-1,2.5,'4',6,null]) assert.equal(game.buy(direct,item,invalid),false)
    assert.equal(game.upgradePrice(direct,item,5),direct.credits)
    assert.ok(game.buy(direct,item,5))
    for (let i=0;i<5;i++) assert.ok(game.buy(gradual,item))
    assert.equal(direct.credits,0)
    assert.deepEqual(direct.levels,gradual.levels)
    assert.equal(direct.fuel,gradual.fuel)
    assert.equal(game.buy(direct,item),false)
  }
})

test('an unaffordable jump buys nothing and mid-tier equipment needs another charge to reach bottom', () => {
  const state = game.createGame(5)
  state.credits = game.upgrades.radius.costs[0]
  assert.equal(game.buy(state,'radius',3),false)
  assert.equal(state.levels.radius,0)
  assert.equal(state.credits,game.upgrades.radius.costs[0])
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

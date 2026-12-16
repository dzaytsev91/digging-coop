const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('rare finds are deterministic, buried, and the detector responds to distance and aim', () => {
  const state = game.createGame(5)
  const {terrain} = state
  assert.equal(terrain.treasures.length, 23)
  assert.deepEqual(terrain.treasures, game.createGame(5).terrain.treasures)
  const find = terrain.treasures[0]
  assert.equal(terrain.isExposed(find), false)
  const point = {x:find.x, y:find.y, z:find.z+2}
  const facing = game.detectTreasure(state,point,{x:0,y:0,z:-1})
  const away = game.detectTreasure(state,point,{x:0,y:0,z:1})
  assert.equal(facing.distance,2)
  assert.equal(facing.capsule,false)
  assert.equal(away.distance,2)
  assert.ok(facing.strength > away.strength + 30)
  assert.ok(game.detectorInterval(facing.distance,facing.facing) <
    game.detectorInterval(away.distance,away.facing))
  assert.ok(game.detectTreasure(state,{x:find.x,y:find.y,z:find.z+5.464},{x:0,y:0,z:-1}))
  assert.equal(game.detectTreasure(state,{x:find.x,y:find.y,z:find.z+5.465},{x:0,y:0,z:-1}),null)
  assert.equal(game.detectTreasure(state,{x:0.5,y:1.68,z:4.7},{x:0,y:0,z:-1}),null)
  assert.equal(game.detectTreasure(state,{x:70,y:20,z:0},{x:0,y:0,z:-1}),null)
})

test('found treasure survives a reload, pays separately and cannot be sold again', () => {
  const state = game.createGame(5)
  const find = state.terrain.treasures[0]
  assert.equal(game.excavate(state,{deposit:find}).status,'empty')
  state.terrain.cut({x:find.x,y:find.y+0.26,z:find.z,radius:0.66})
  assert.equal(game.excavate(state,{deposit:find}).status,'treasure')
  const restored = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  const point = {x:find.x,y:find.y,z:find.z+1}
  assert.ok(restored.terrain.collected.has(find.id))
  assert.ok(game.detectTreasure(restored,point,{x:0,y:0,z:-1}).distance > 5)
  assert.equal(game.exchange(restored),0)
  assert.equal(game.exchangeTreasures(restored),game.treasures[find.treasure].value)
  assert.equal(game.exchangeTreasures(restored),0)
  assert.equal(restored.credits,game.treasures[find.treasure].value)
})

test('the metal detector distinguishes buried capsules and stops responding once collected', () => {
  const state = game.createGame(5)
  const {x,depth,z} = game.capsules[0]
  const capsule = state.terrain.depositAt(x,depth,z)
  const origin = {x:capsule.x,y:capsule.y-2,z:capsule.z}
  const direction = {x:0,y:1,z:0}
  assert.equal(state.terrain.isExposed(capsule),false)
  const signal = game.detectTreasure(state,origin,direction)
  assert.equal(signal.capsule,true)
  assert.equal(signal.distance,2)
  state.terrain.collect(capsule.id)
  assert.notEqual(game.detectTreasure(state,origin,direction)?.capsule,true)
})

test('starter jetpack has limited lift and subsequent levels improve speed and capacity', () => {
  const state = game.createGame(5)
  state.credits = 2000
  state.record = 108
  assert.ok(game.buy(state,'jetpack'))
  const basic = game.jetpackStats(state)
  assert.ok(basic.speed * basic.seconds < 8)
  for (let level=2;level<=3;level++) {
    const previous=game.jetpackStats(state)
    assert.ok(game.buy(state,'jetpack'))
    assert.ok(game.jetpackStats(state).speed > previous.speed)
    assert.ok(game.jetpackStats(state).seconds > previous.seconds)
  }
  assert.ok(game.jetpackStats(state).speed * game.jetpackStats(state).seconds < 80)
})

test('cheap and mid-priced finds trigger the detector, survive a save and sell alongside original valuables', () => {
  const state = game.createGame(5)
  const {terrain} = state
  const cheap = terrain.treasures.filter(item => game.treasures[item.treasure].value < 10)
  const mid = terrain.treasures.filter(item => {
    const price = game.treasures[item.treasure].value
    return price >= 10 && price < 110
  })
  assert.equal(cheap.length, 7)
  assert.equal(mid.length, 5)
  assert.ok(new Set(mid.map(item => item.treasure)).size >= 3)
  const finds = [...cheap,...mid]
  assert.equal(new Set(terrain.treasures.map(item => item.id)).size, 23)
  assert.deepEqual(terrain.treasures.slice(0,11).map(item => item.y),
    [-5.5,-14.5,-24.5,-35.5,-46.5,-57.5,-68.5,-79.5,-90.5,-101.5,-109.5])
  for (const find of finds) {
    const {x,y,z} = find
    assert.equal(terrain.depositAt(Math.floor(x),Math.floor(-y),Math.floor(z)), find)
    const signal = game.detectTreasure(state,{x,y:y+0.5,z},{x:0,y:-1,z:0})
    assert.equal(signal.distance,0.5)
    assert.equal(signal.capsule,false)
    terrain.cut({x,y,z,radius:0.45})
    assert.equal(game.excavate(state,{deposit:find}).status,'treasure')
  }
  state.treasureCargo[0] = 1
  const saved = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.ok(finds.every(item => saved.terrain.collected.has(item.id)))
  const total = finds.reduce((sum,item) => sum + game.treasures[item.treasure].value, 110)
  assert.equal(game.exchangeTreasures(saved),total)
  assert.equal(game.exchangeTreasures(saved),0)
})

test('an out-of-range artifact does not mask a capsule within its extended radius', () => {
  const state = game.createGame(5)
  const origin = {x:0,y:0,z:0}
  const aim = {x:1,y:0,z:0}
  const artifact = {id:1,x:5.465,y:0,z:0,treasure:0}
  const capsule = {id:2,x:6.071,y:0,z:0,capsule:0}
  state.terrain.detectorTargets.splice(0,Infinity,artifact,capsule)
  assert.equal(game.detectTreasure(state,origin,aim).capsule,true)
  capsule.x = 6.073
  assert.equal(game.detectTreasure(state,origin,aim),null)
  artifact.x = 5.464
  assert.equal(game.detectTreasure(state,origin,aim).capsule,false)
  assert.equal(game.detectorInterval(5.4648,1,false),game.detectorInterval(6.072,1,true))
})

test('ten seeds have 5 percent more detectable artifacts, without changing capsule count', () => {
  let total = 0
  for (let seed=0; seed<10; seed++) {
    const state = game.createGame(seed)
    const {treasures, detectorTargets} = state.terrain
    assert.ok([23,24].includes(treasures.length))
    assert.equal(detectorTargets.length,treasures.length + 3 + state.terrain.hazards.length)
    total += treasures.length
    for (const item of treasures.slice(22)) {
      const signal = game.detectTreasure(state,item,{x:0,y:-1,z:0})
      assert.equal(signal.distance,0)
      assert.equal(signal.capsule,false)
    }
  }
  assert.equal(total,231)
})

test('extra detector hazards trigger once on excavation, clear loot and bill only the miner', () => {
  const state = game.createGame(5)
  const {terrain} = state
  assert.equal(terrain.hazards.length,5)
  assert.deepEqual(terrain.hazards,game.createGame(5).terrain.hazards)
  const item = terrain.hazards[0]
  assert.equal(game.detectTreasure(state,item,{x:0,y:-1,z:0}).distance,0)
  assert.equal(game.excavate(state,{deposit:item}).status,'empty')
  state.cargo[1] = 3
  state.treasureCargo[0] = 2
  state.credits = 40
  state.debt = 8
  const result = game.excavate(state,{point:item,direction:{x:0,y:-1,z:0}})
  assert.equal(result.status,'blast')
  assert.ok(Number.isInteger(result.bill) && result.bill >= 50 && result.bill <= 200)
  assert.equal(state.debt,result.bill-40+8)
  assert.equal(state.credits,0)
  assert.deepEqual(state.position,game.spawn)
  assert.equal(game.cargoCount(state)+game.treasureValue(state),0)
  assert.equal(state.charge,47)
  const restored = game.restore(game.serialize(state))
  assert.ok(restored.terrain.collected.has(item.id))
  assert.equal(restored.debt,state.debt)
  assert.equal(game.excavate(restored,{deposit:item}).status,'empty')
})

test('directly digging a partly exposed hazard triggers it even with a full bag', () => {
  const state = game.createGame(7)
  const item = state.terrain.hazards[1]
  state.terrain.cut({x:item.x,y:item.y+.48,z:item.z,radius:.4})
  state.cargo[0] = game.capacity(state,'bag')
  state.credits = 5100
  const result = game.excavate(state,{deposit:item})
  assert.equal(result.status,'blast')
  assert.equal(state.credits,5100-result.bill)
  assert.equal(state.debt,0)
  assert.equal(game.cargoCount(state),0)
})

test('mineral discoveries belong to the miner and survive sales and reloads', () => {
  const state = game.createGame(5)
  const other = game.createGame(5,state.terrain)
  const ore = state.terrain.depositAt(0,0,0)
  game.excavate(state,{point:{x:ore.x,y:0,z:ore.z},direction:{x:0,y:-1,z:0}})
  assert.equal(game.excavate(state,{deposit:ore}).status,'ore')
  assert.deepEqual(state.discovered,['stone'])
  assert.deepEqual(other.discovered,[])
  const old = game.serialize(state)
  delete old.discovered
  assert.deepEqual(game.restore(old).discovered,['stone'])
  game.exchange(state)
  assert.deepEqual(game.restore(game.serialize(state)).discovered,['stone'])
})

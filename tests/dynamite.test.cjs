const test = require('node:test')
const assert = require('node:assert/strict')
const game = require('../logic.js')

test('a purchase costs 100 and a single throw follows gravity, lands and lasts three seconds', () => {
  const state = game.createGame(5)
  state.credits = 99
  assert.equal(game.buyDynamite(state),false)
  state.credits++
  assert.equal(game.buyDynamite(state),true)
  assert.equal(state.credits,0)
  const restored = game.restore(game.serialize(state))
  const pose = {...game.spawn,pitch:0}
  const ball = game.throwDynamite(restored,pose,1000)
  assert.equal(restored.dynamite,0)
  assert.equal(game.throwDynamite(restored,pose,1000),null)
  game.advanceThrow(restored.terrain,ball,1200)
  assert.ok(ball.z < pose.z && ball.y < pose.y+1.54)
  assert.equal(game.advanceThrow(restored.terrain,ball,3999),false)
  assert.ok(ball.y >= 0 && ball.y < .12)
  assert.equal(game.advanceThrow(restored.terrain,ball,4000),true)
})

test('shovel cuts cannot chip rock but a blast makes a persistent 1.5 metre cavity', () => {
  const state = game.createGame(8)
  const terrain = state.terrain
  const p = terrain.rocks[0]
  assert.equal(game.excavate(state,{point:p,direction:{x:0,y:-1,z:0}}).status,'rock')
  assert.equal(state.charge,48)
  terrain.cut({x:p.x,y:p.y+.5,z:p.z,radius:1.3,shovel:true})
  assert.ok(terrain.density(p.x,p.y,p.z)>0)
  game.detonate(state,p)
  assert.ok(terrain.density(p.x,p.y,p.z)<0)
  assert.ok(terrain.density(p.x,p.y-1.45,p.z)<0)
  assert.ok(terrain.density(p.x,p.y-1.56,p.z)>0)
  const loaded = game.restore(game.serialize(state))
  assert.ok(loaded.terrain.density(p.x,p.y,p.z)<0)
  assert.ok(loaded.terrain.density(p.x,p.y-1.45,p.z)<0)
  assert.ok(loaded.terrain.density(p.x,p.y-1.56,p.z)>0)
  const legacy = game.createGame(8).terrain
  legacy.cut({x:p.x,y:p.y,z:p.z,radius:.8})
  legacy.cut({x:p.x,y:p.y,z:p.z,radius:.9,shovel:true})
  assert.ok(legacy.density(p.x,p.y,p.z)<0)
})

test('blast destroys intersecting minerals without rewards and preserves quest objects', () => {
  const state = game.createGame(5)
  const ore = state.terrain.depositAt(0,0,0)
  game.detonate(state,{x:ore.x+1.55,y:ore.y,z:ore.z})
  assert.ok(state.terrain.collected.has(ore.id))
  assert.equal(game.cargoCount(state),0)
  const capsule = state.terrain.detectorTargets.find(item=>item.capsule===0)
  game.detonate(state,capsule)
  assert.equal(state.terrain.collected.has(capsule.id),false)
  const loaded = game.restore(game.serialize(state))
  assert.ok(loaded.terrain.collected.has(ore.id))
  assert.equal(loaded.found[0],false)
})

test('a falling throw lands on exposed rock and breaks it without piercing the world floor', () => {
  const state = game.createGame(5)
  const {terrain} = state
  const p = terrain.rocks.find(r=> Math.abs(r.x)<2 && Math.abs(r.z)<2)
  const top = p.y+p.radius
  for (let y=top+.6; y<0; y+=.8) terrain.cut({x:p.x,y,z:p.z,radius:1,shovel:true})
  state.dynamite=1
  const ball = game.throwDynamite(state,{x:p.x,y:top+.16,z:p.z,yaw:0,pitch:-Math.PI/2},0)
  ball.id='flight'
  state.flights.push(ball)
  game.advanceThrow(terrain,ball,100)
  const loaded = game.restore(game.serialize(state))
  const resumed = loaded.flights[0]
  assert.equal(game.advanceThrow(loaded.terrain,resumed,3000),true)
  assert.ok(resumed.y>=top && resumed.y<top+.13)
  game.detonate(loaded,resumed)
  assert.ok(loaded.terrain.density(p.x,top-.25,p.z)<0)
  game.detonate(loaded,{x:p.x,y:-111.97,z:p.z})
  assert.ok(loaded.terrain.density(p.x,-112.2,p.z)>0)
})

test('unobstructed throws land 30 percent farther across different camera angles', () => {
  const state = game.createGame(5)
  for (const [pitch,previous] of [[0,3.15],[-.385,2.0544],[-.8,1.1583],[.4,4.1908]]) {
    state.dynamite = 1
    const pose = {...game.spawn,pitch,yaw:.7}
    const ball = game.throwDynamite(state,pose,0)
    game.advanceThrow(state.terrain,ball,3000)
    const distance = Math.hypot(ball.x-pose.x,ball.z-pose.z)
    assert.ok(Math.abs(distance - previous*1.3)<.01)
  }
})

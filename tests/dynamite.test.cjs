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
  let top = p.y
  while (terrain.rockAt(p.x,top,p.z)>0) top+=.001
  for (let y=top+.6; y<0; y+=.8) terrain.cut({x:p.x,y,z:p.z,radius:1,shovel:true,strata:true})
  state.dynamite=1
  const ball = game.throwDynamite(state,{x:p.x,y:top+.16,z:p.z,yaw:0,pitch:-Math.PI/2},0)
  ball.id='flight'
  state.flights.push(ball)
  game.advanceThrow(terrain,ball,100)
  const loaded = game.restore(game.serialize(state))
  const resumed = loaded.flights[0]
  assert.equal(game.advanceThrow(loaded.terrain,resumed,3000),true)
  assert.ok(Math.abs(terrain.rockAt(resumed.x,resumed.y-.055,resumed.z))<.005)
  game.detonate(loaded,resumed)
  assert.ok(loaded.terrain.density(p.x,top-.25,p.z)<0)
  game.detonate(loaded,{x:p.x,y:-111.97,z:p.z})
  assert.ok(loaded.terrain.density(p.x,-112.2,p.z)>0)
})

test('unobstructed throws land another 15 percent farther across different camera angles', () => {
  const state = game.createGame(5)
  for (const [pitch,previous] of [[0,3.15],[-.385,2.0544],[-.8,1.1583],[.4,4.1908]]) {
    state.dynamite = 1
    const pose = {...game.spawn,pitch,yaw:.7}
    const ball = game.throwDynamite(state,pose,0)
    // Measure the first contact separately from the slide.
    for (let step=1;step<=360;step++) {
      game.advanceThrow(state.terrain,ball,Math.ceil(step*1000/120))
      if (ball.vy===0) break
    }
    const distance = Math.hypot(ball.x-pose.x,ball.z-pose.z)
    assert.ok(Math.abs(distance - previous*1.3*1.15)<.04)
    game.advanceThrow(state.terrain,ball,3000)
    assert.ok(Math.hypot(ball.x-pose.x,ball.z-pose.z)>distance)
    assert.equal(Math.hypot(ball.vx,ball.vy,ball.vz),0)
  }
})

test('surface contact preserves motion along walls, slopes and open ledges', () => {
  const start = {x:0,y:0,z:0,vx:3,vy:0,vz:0,started:0,step:0}
  const wall = {...start}
  game.advanceThrow({density:x=>x-.3},wall,550)
  assert.ok(wall.x<.3 && wall.y < -2)
  const slope = {density:(x,y)=>-y-.6*x}
  const sliding = {...start,y:.1,vx:0}
  game.advanceThrow(slope,sliding,800)
  assert.ok(sliding.x>.6 && sliding.y<-.3)
  const resumed = {...start,y:.1,vx:0}
  for (let t=10;t<=800;t+=10) game.advanceThrow(slope,resumed,t)
  assert.deepEqual(resumed,sliding)
  const ledge = {...start,y:.06}
  game.advanceThrow({density:(x,y)=>x<.18?-y:-1},ledge,600)
  assert.ok(ledge.x>.18 && ledge.y < -1)
})

test('a drop on a curved excavation slides to the bottom and falls again when support disappears', () => {
  const {terrain} = game.createGame(5)
  terrain.cut({x:0,y:0,z:0,radius:1.4,blast:true})
  const ball = {started:0,step:0,x:1.25,y:.2,z:0,vx:0,vy:0,vz:0}
  game.advanceThrow(terrain,ball,1400)
  assert.ok(Math.abs(ball.x)<.2 && ball.y< -1.25)
  terrain.cut({x:0,y:-1.4,z:0,radius:1.4,blast:true})
  game.advanceThrow(terrain,ball,2400)
  assert.ok(ball.y< -2.6)
})

test('hard strata extend past the old sphere without refilling saved tunnels', () => {
  const t = game.createGame(5).terrain
  const p = t.rocks.find(r=> Math.abs(r.x)<2 && Math.abs(r.z)<2)
  const reach = 1.45*p.radius
  const a = {x:p.x+p.cos*reach, y:p.y+p.slope*reach, z:p.z+p.sin*reach}
  assert.ok(t.rockAt(a.x,a.y,a.z)>0)
  assert.ok(t.rockAt(p.x,p.y+.8*p.radius,p.z)<0)
  t.cut({...a,radius:.55,shovel:true,strata:true})
  assert.ok(t.density(a.x,a.y,a.z)>0)
  const old = game.createGame(5).terrain
  old.cut({...a,radius:.55,shovel:true})
  assert.ok(old.density(a.x,a.y,a.z)<0)
})
